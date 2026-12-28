import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  createDuckDB,
  type DuckDBConnection,
  NODE_RUNTIME,
  VoidLogger,
} from "@duckdb/duckdb-wasm/blocking";
import { beforeAll, describe, expect, it } from "vitest";
import { downloadSql, fileViewsSql, JUDGE } from "./init_sql.ts";

// The same engine the page runs, on in-memory tables.
let conn: DuckDBConnection;
beforeAll(async () => {
  const dist = dirname(
    createRequire(import.meta.url).resolve("@duckdb/duckdb-wasm/dist/duckdb-eh.wasm"),
  );
  const bundle = (kind: string) => ({
    mainModule: join(dist, `duckdb-${kind}.wasm`),
    mainWorker: join(dist, `duckdb-node-${kind}.worker.cjs`),
  });
  const db = await createDuckDB(
    { mvp: bundle("mvp"), eh: bundle("eh") },
    new VoidLogger(),
    NODE_RUNTIME,
  );
  await db.instantiate(() => {});
  conn = db.connect();
  conn.query(JUDGE);
});

const SCORES = { plankton: 10, rare: 60, deepcut: 85, krillion: 100 };
type Row = [answer: string, tier: keyof typeof SCORES, players: number, id?: number];

function judge(...rows: Row[]) {
  const values = rows.map(
    ([answer, tier, players, id = 1]) =>
      `('2026-12-28', '12_50', ${id}, '${answer}', '${tier}', ${SCORES[tier]}, ${players})`,
  );
  conn.query(`CREATE OR REPLACE TABLE t AS
    FROM (VALUES ${values.join()}) v(dt, "fetch", id, answer, tier, score, players)`);
  return conn
    .query(`SELECT answer, earned, bonus::INT AS bonus, verdict FROM judge('t') ORDER BY id, rank`)
    .toArray()
    .map((r: { toJSON(): unknown }) => r.toJSON());
}

describe("judge", () => {
  it("finds nothing wrong when tiers already follow picks", () => {
    expect(judge(["a", "plankton", 9], ["b", "rare", 5], ["c", "krillion", 1])).toEqual([
      { answer: "a", earned: "plankton", bonus: 0, verdict: "right" },
      { answer: "b", earned: "rare", bonus: 0, verdict: "right" },
      { answer: "c", earned: "krillion", bonus: 0, verdict: "right" },
    ]);
  });

  it("deals Krillion's own tier sizes out by picks", () => {
    const rows = judge(["Bhutan", "krillion", 90], ["Peru", "rare", 20], ["Mexico", "plankton", 5]);
    expect(rows).toEqual([
      { answer: "Bhutan", earned: "plankton", bonus: 90, verdict: "over" },
      { answer: "Peru", earned: "rare", bonus: 0, verdict: "right" },
      { answer: "Mexico", earned: "krillion", bonus: -90, verdict: "under" },
    ]);
  });

  it("settles ties in Krillion's favour", () => {
    const rows = judge(["a", "krillion", 0], ["b", "deepcut", 0], ["c", "rare", 0]);
    expect(rows).toMatchObject(rows.map(() => ({ verdict: "right" })));
  });

  it("judges each question on its own", () => {
    const rows = judge(
      ["a", "plankton", 9],
      ["b", "rare", 5],
      ["c", "plankton", 900, 2],
      ["d", "rare", 500, 2],
    );
    expect(rows).toHaveLength(4);
    expect(rows).toMatchObject(rows.map(() => ({ verdict: "right" })));
  });
});

it("the database file's views show each day's latest fetch", () => {
  conn.query(`
    CREATE OR REPLACE TABLE question_all AS FROM (VALUES
      ('2026-12-27', '23_50', 1), ('2026-12-28', '00_50', 1), ('2026-12-28', '01_50', 1)
    ) v(dt, "fetch", id);
    CREATE OR REPLACE TABLE answer_all AS
      SELECT *, 'a' AS answer, 'rare' AS tier, 60 AS score, 1 AS players FROM question_all;
    ${fileViewsSql}`);
  for (const view of ["question", "answer"]) {
    const rows = conn
      .query(`SELECT dt || ' ' || "fetch" AS slot FROM ${view} ORDER BY slot`)
      .toArray();
    expect(rows.map((r: { slot: string }) => r.slot)).toEqual([
      "2026-12-27 23_50",
      "2026-12-28 01_50",
    ]);
  }
  expect(conn.query("FROM judged_all").numRows).toBe(3);
});

it("the download points at the site it came from", () => {
  expect(downloadSql("https://krillion.example")).toContain(
    "SET VARIABLE api = 'https://krillion.example/api';",
  );
});
