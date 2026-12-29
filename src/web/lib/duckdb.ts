import { type AsyncDuckDBConnection, AsyncDuckDB, VoidLogger } from "@duckdb/duckdb-wasm";
import workerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import wasmUrl from "virtual:duckdb-wasm";
import { z } from "zod";
import { indexSql, viewsSql } from "./init_sql.ts";

let session: Promise<AsyncDuckDBConnection> | null = null;

/** The page's one DuckDB session, started on first use. */
function connect(): Promise<AsyncDuckDBConnection> {
  session ??= start().catch((error: unknown) => {
    session = null;
    throw error;
  });
  return session;
}

async function start(): Promise<AsyncDuckDBConnection> {
  const db = new AsyncDuckDB(new VoidLogger(), new Worker(workerUrl));
  const wasm = URL.createObjectURL(await fetchWasm());
  try {
    await db.instantiate(wasm);
  } finally {
    URL.revokeObjectURL(wasm);
  }
  // Counts and sums come back as 64-bit integers, which would otherwise surface as BigInts.
  await db.open({ query: { castBigIntToDouble: true, castDecimalToDouble: true } });
  const conn = await db.connect();
  // DuckDB loads its Parquet reader the first time it's needed. Get it from here instead of
  // extensions.duckdb.org. DuckDB still checks its signature.
  await conn.query(`SET custom_extension_repository = '${location.origin}/duckdb'`);
  return conn;
}

/** Shipped gzipped, to fit under Cloudflare's asset size limit. See `vite.config.ts`. */
async function fetchWasm(): Promise<Blob> {
  const res = await fetch(wasmUrl);
  if (!res.ok || !res.body) throw new Error(`DuckDB's WebAssembly returned ${res.status}`);
  const body = wasmUrl.endsWith(".gz")
    ? res.body.pipeThrough(new DecompressionStream("gzip"))
    : res.body;
  const bytes = await new Response(body).arrayBuffer();
  return new Blob([bytes], { type: "application/wasm" });
}

/** Read the index and define the views. Run it again to pick up new snapshots. */
export async function refresh(): Promise<{ files: number }> {
  const conn = await connect();
  await conn.query(indexSql(location.origin));
  const [count] = await query(
    z.object({ files: z.number() }),
    "SELECT count(*) AS files FROM files",
  );
  const files = count?.files ?? 0;
  if (files > 0) await conn.query(viewsSql);
  return { files };
}

/** A query's columns, for more rows than are worth turning into objects. */
export async function columns(sql: string) {
  const conn = await connect();
  const table = await conn.query(sql);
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
  const conn = await connect();
  const statement = await conn.prepare(sql);
  try {
    const result = await statement.query(...params);
    return z.array(row).parse(result.toArray().map((r: { toJSON(): unknown }) => r.toJSON()));
  } finally {
    await statement.close();
  }
}
