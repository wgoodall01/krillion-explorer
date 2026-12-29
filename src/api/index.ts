import { exports } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { getDb } from "./db/client.ts";
import { DerivedTable, Period } from "./derived.ts";
import { fetches, files } from "./db/schema.ts";
import { PARQUET_TYPE, toParquet } from "./parquet.ts";
import { DERIVED_VERSION, type FileRow } from "./tables.schema.ts";

export { Deriver } from "./derived.ts";
export { Fetcher } from "./fetcher.ts";

/** Objects are written once under a unique key and never change. */
const IMMUTABLE = "public, max-age=31536000, immutable";
/** Said out loud everywhere else: Workers Cache sits in front of this Worker, and without a
 * Cache-Control header it's allowed to guess. */
const NO_STORE = "no-store";
/** Only changes when `DERIVED_VERSION` does, which changes its URL. */
const DERIVED = "public, max-age=14400";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

// Everything here is public, so let other origins (a notebook, another site) read it.
app.use(
  "*",
  cors({
    origin: "*",
    allowMethods: ["GET", "HEAD"],
    allowHeaders: ["Range", "If-None-Match"],
    exposeHeaders: ["Content-Length", "Content-Range", "Accept-Ranges", "ETag"],
  }),
);

app.get("/files.parquet", async (c) => {
  const db = await getDb(c.env.DB);
  const rows: FileRow[] = await db
    .select({
      filename: files.filename,
      table_name: files.tableName,
      dt: fetches.dt,
      fetch: fetches.fetch,
      bytes: files.bytes,
      rows: files.rows,
    })
    .from(files)
    .innerJoin(fetches, eq(files.fetchId, fetches.id))
    .orderBy(asc(files.filename));
  return parquet(
    toParquet(rows, [
      ["filename", "STRING"],
      ["table_name", "STRING"],
      ["dt", "STRING"],
      ["fetch", "STRING"],
      ["bytes", "INT32"],
      ["rows", "INT32"],
    ]),
  );
});

app.get("/fetches.parquet", async (c) => {
  const db = await getDb(c.env.DB);
  const rows = await db
    .select({
      id: fetches.id,
      dt: fetches.dt,
      fetch: fetches.fetch,
      status: fetches.status,
      trigger: fetches.trigger,
      started_at: fetches.startedAt,
      finished_at: fetches.finishedAt,
      error: fetches.error,
    })
    .from(fetches)
    .orderBy(asc(fetches.id));
  return parquet(
    toParquet(rows, [
      ["id", "INT32"],
      ["dt", "STRING"],
      ["fetch", "STRING"],
      ["status", "STRING"],
      ["trigger", "STRING"],
      ["started_at", "STRING"],
      ["finished_at", "STRING"],
      ["error", "STRING"],
    ]),
  );
});

/**
 * `derived/summary.parquet?v=1&dt=2026-12-29&until=11:50` covers that day's snapshots up to 11:50, and
 * is a 404 until there is one at 11:50. So a table that's been served is complete, and can be cached.
 * Any `v` but `DERIVED_VERSION` is a 404 too.
 */
app.get("/derived/:file", async (c) => {
  const table = DerivedTable.safeParse(/^(\w+)\.parquet$/.exec(c.req.param("file"))?.[1]);
  const current = c.req.query("v") === String(DERIVED_VERSION);
  if (!table.success || !current) return c.text("Not found\n", 404, { "Cache-Control": NO_STORE });
  const period = Period.safeParse(c.req.query());
  if (!period.success) {
    return c.text("Needs dt=YYYY-MM-DD and until=HH:MM\n", 400, { "Cache-Control": NO_STORE });
  }
  const { dt, until } = period.data;
  const deriver = exports.Deriver.getByName(`${table.data} ${dt} ${until}`);
  const body = await deriver.run(table.data, { dt, until });
  if (!body) return c.text("No such snapshot yet\n", 404, { "Cache-Control": NO_STORE });
  return parquet(body, DERIVED);
});

/**
 * The bucket, passed straight through.
 *
 * In production, Workers Cache answers most of these without running this code. It also owns
 * range requests: it strips `Range`, stores the full 200 we return, and slices that. So the
 * 206 branch only runs where there's no cache in front, which is local dev.
 */
app.get("/data/:key{.+}", async (c) => {
  const object = await c.env.BUCKET.get(c.req.param("key"), {
    onlyIf: c.req.raw.headers,
    range: c.req.raw.headers,
  });
  if (!object) return c.text("Not found\n", 404, { "Cache-Control": NO_STORE });

  const headers = new Headers({ "Accept-Ranges": "bytes", "Cache-Control": IMMUTABLE });
  object.writeHttpMetadata(headers);
  headers.set("ETag", object.httpEtag);
  if (!("body" in object)) return new Response(null, { status: 304, headers });

  const { offset, length } = servedRange(object);
  headers.set("Content-Length", String(length));
  if (length === object.size) return new Response(object.body, { headers });
  headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
  return new Response(object.body, { status: 206, headers });
});

/**
 * Which bytes R2 actually returned. It ignores a range it can't satisfy and sends it all.
 *
 * Read by value rather than with `in`: at runtime every key is present, some undefined.
 */
function servedRange(object: R2Object): { offset: number; length: number } {
  const range: { offset?: number; length?: number; suffix?: number } = object.range ?? {};
  const length = Math.min(range.suffix ?? range.length ?? object.size, object.size);
  if (range.suffix !== undefined) return { offset: object.size - length, length };
  const offset = range.offset ?? 0;
  return { offset, length: Math.min(length, object.size - offset) };
}

/** Fetch now. `curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" .../api/admin/fetch` */
app.post("/admin/fetch", async (c) => {
  if (!(await isAdmin(c.req.header("Authorization"), c.env.ADMIN_TOKEN))) {
    return c.json({ error: "Unauthorized" }, 401, { "Cache-Control": NO_STORE });
  }
  const result = await fetcher().runManual();
  return c.json(result, result.status === "ok" ? 200 : 502, { "Cache-Control": NO_STORE });
});

app.notFound((c) => c.json({ error: "Not found" }, 404, { "Cache-Control": NO_STORE }));
app.onError((error, c) => {
  console.error({ message: "Unhandled error", path: c.req.path, error: String(error) });
  return c.json({ error: "Internal error" }, 500, { "Cache-Control": NO_STORE });
});

function parquet(body: ArrayBuffer, cache = NO_STORE): Response {
  return new Response(body, {
    headers: { "Content-Type": PARQUET_TYPE, "Cache-Control": cache },
  });
}

const fetcher = () => exports.Fetcher.getByName("krillion");

const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));

/** Compared as digests: `timingSafeEqual` needs equal lengths, and this hides the real one. */
async function isAdmin(header: string | undefined, token: string | undefined): Promise<boolean> {
  if (!token || !header) return false;
  const [given, wanted] = await Promise.all([digest(header), digest(`Bearer ${token}`)]);
  return crypto.subtle.timingSafeEqual(given, wanted);
}

export default {
  fetch: app.fetch,
  async scheduled() {
    await fetcher().runScheduled();
  },
} satisfies ExportedHandler<Env>;
