import { type AsyncDuckDBConnection, AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import workerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasmUrl from "virtual:duckdb-wasm";
import { z } from "zod";
import { indexSql, viewsSql } from "./init_sql.ts";

type Session = {
  conn: AsyncDuckDBConnection;
  /** Never resolves. Rejects if the worker dies, after which DuckDB won't answer anything. */
  crashed: Promise<never>;
};

let session: Promise<Session> | null = null;

/** The page's one DuckDB session, started on first use. */
function connect(): Promise<Session> {
  session ??= start().catch((error: unknown) => {
    session = null;
    throw error;
  });
  return session;
}

/** How long the download can go without receiving anything. */
const STALLED_MS = 30_000;
/** How long DuckDB can take to start, once downloaded. Slow phones need several seconds. */
const START_MS = 60_000;

async function start(): Promise<Session> {
  // Before the worker, so a failed download leaves nothing to clean up.
  const wasm = URL.createObjectURL(await fetchWasm());
  const { worker, crashed, dispose } = startWorker();
  try {
    const conn = await Promise.race([
      open(worker, wasm),
      crashed,
      timeout(START_MS, "DuckDB took too long to start"),
    ]);
    return { conn, crashed };
  } catch (error) {
    // Each one can hold a lot of memory, and there may be another try.
    worker.terminate();
    throw error;
  } finally {
    dispose();
    URL.revokeObjectURL(wasm);
  }
}

async function open(worker: Worker, wasm: string): Promise<AsyncDuckDBConnection> {
  const db = new AsyncDuckDB(new VoidLogger(), worker);
  await db.instantiate(wasm);
  // Counts and sums come back as 64-bit integers, which would otherwise surface as BigInts.
  await db.open({ query: { castBigIntToDouble: true, castDecimalToDouble: true } });
  const conn = await db.connect();
  // Get DuckDB's Parquet reader from here instead of extensions.duckdb.org. DuckDB still checks
  // its signature. It would load by itself when first needed, but this way it's part of starting.
  await conn.query(`SET custom_extension_repository = '${location.origin}/duckdb'`);
  await conn.query("LOAD parquet");
  return conn;
}

/**
 * DuckDB's worker, and a way to hear that it failed.
 *
 * DuckDB forgets its pending requests when its worker has an error, and doesn't catch a failure
 * to compile or start its WebAssembly. Either way its promises never settle. So the worker gets
 * a few lines of our own first, which pass on any rejection nobody handled.
 */
function startWorker() {
  const source = `
    addEventListener("unhandledrejection", (e) => postMessage({ unhandled: String(e.reason) }));
    importScripts(${JSON.stringify(new URL(workerUrl, location.href).href)});`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const worker = new Worker(url);
  const starting = new AbortController();
  const crashed = new Promise<never>((_, reject) => {
    worker.addEventListener("error", (e) => {
      reject(new Error(`DuckDB's worker failed: ${e.message || "it didn't load"}`));
    });
    // Only while starting. After that, a stray rejection needn't mean that DuckDB is broken.
    worker.addEventListener(
      "message",
      (e: MessageEvent<{ unhandled?: string }>) => {
        if (e.data.unhandled === undefined) return;
        e.stopImmediatePropagation(); // DuckDB wouldn't know what it is.
        reject(new Error(`DuckDB didn't start: ${e.data.unhandled}`));
      },
      { signal: starting.signal },
    );
  });
  // It can happen with no query waiting. The next one will report it.
  crashed.catch(() => {});
  const dispose = () => {
    starting.abort();
    URL.revokeObjectURL(url);
  };
  return { worker, crashed, dispose };
}

function timeout(ms: number, message: string): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new DOMException(message, "TimeoutError")), ms);
  });
}

/** Shipped gzipped, to fit under Cloudflare's asset size limit. See `vite.config.ts`. */
async function fetchWasm(): Promise<Blob> {
  const stalled = new AbortController();
  const giveUp = () =>
    stalled.abort(new DOMException("Downloading DuckDB stalled", "TimeoutError"));
  let timer = setTimeout(giveUp, STALLED_MS);
  try {
    const res = await fetch(wasmUrl, { signal: stalled.signal });
    if (!res.ok || !res.body) throw new Error(`DuckDB's WebAssembly returned ${res.status}`);
    const progress = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(chunk, controller) {
        clearTimeout(timer);
        timer = setTimeout(giveUp, STALLED_MS);
        controller.enqueue(chunk);
      },
    });
    const received = res.body.pipeThrough(progress);
    const body = wasmUrl.endsWith(".gz")
      ? received.pipeThrough(new DecompressionStream("gzip"))
      : received;
    const bytes = await new Response(body).arrayBuffer();
    return new Blob([bytes], { type: "application/wasm" });
  } catch (error) {
    // Reading the body can fail with a plain AbortError instead of the reason we gave.
    stalled.signal.throwIfAborted();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Read the index and define the views. Run it again to pick up new snapshots. */
export async function refresh(): Promise<{ files: number }> {
  const { conn, crashed } = await connect();
  await Promise.race([conn.query(indexSql(location.origin)), crashed]);
  const [count] = await query(
    z.object({ files: z.number() }),
    "SELECT count(*) AS files FROM files",
  );
  const files = count?.files ?? 0;
  if (files > 0) await Promise.race([conn.query(viewsSql), crashed]);
  return { files };
}

/** A query's columns, for more rows than are worth turning into objects. */
export async function columns(sql: string) {
  const { conn, crashed } = await connect();
  const table = await Promise.race([conn.query(sql), crashed]);
  return {
    length: table.numRows,
    /** A numeric column. */
    numbers: (name: string): Float64Array => Float64Array.from(table.getChild(name)?.toArray()),
    /** One value of a text column, read when it's asked for. */
    text: (name: string, row: number) => String(table.getChild(name)?.get(row) ?? ""),
  };
}

/** Run one query. `params` fill its `?`s. */
export async function query<Row extends z.ZodType>(
  row: Row,
  sql: string,
  params: readonly (string | number)[] = [],
): Promise<z.infer<Row>[]> {
  const { conn, crashed } = await connect();
  const run = async () => {
    const statement = await conn.prepare(sql);
    try {
      const result = await statement.query(...params);
      return z.array(row).parse(result.toArray().map((r: { toJSON(): unknown }) => r.toJSON()));
    } finally {
      await statement.close();
    }
  };
  return Promise.race([run(), crashed]);
}
