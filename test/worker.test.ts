import { reset, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "../src/api/db/client.ts";
import { fetches, files } from "../src/api/db/schema.ts";
import { answersToParquet } from "../src/api/parquet.ts";
import { POINTS } from "../src/web/lib/tiers.ts";
import type { Tier } from "../src/api/tables.schema.ts";
import { partitionFor } from "../src/api/time.ts";
import { readParquet } from "../src/web/lib/parquet.ts";
import { fakeKrillion } from "./fake_krillion.ts";

const today = () => partitionFor(new Date()).dt;
const stub = () => exports.Fetcher.getByName("krillion");
const get = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`https://x.test/api/${path}`, init));
/** Read the way the site does. */
const rows = async (path: string) => readParquet(await (await get(path)).arrayBuffer());
const trigger = (token = "test-token") =>
  get("admin/fetch", { method: "POST", headers: { Authorization: `Bearer ${token}` } });
const pendingAlarm = () => runInDurableObject(stub(), (_, state) => state.storage.getAlarm());

let krillion: ReturnType<typeof fakeKrillion>;
beforeEach(async () => {
  krillion = fakeKrillion(today());
  // `reset` empties D1, but the isolate lives on and remembers having migrated it.
  await migrate(env.DB);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

describe("the manual trigger", () => {
  it("needs the token", async () => {
    expect((await get("admin/fetch", { method: "POST" })).status).toBe(401);
    expect((await trigger("wrong")).status).toBe(401);
    expect(krillion.requests).toEqual([]);
  });

  it("extracts, stores and indexes both tables", async () => {
    const res = await trigger();
    expect(res.status).toBe(200);
    const listed = await rows("files.parquet");
    expect(listed).toMatchObject([
      { table_name: "answer", dt: today(), rows: 5 },
      { table_name: "question", dt: today(), rows: 2 },
    ]);
    expect(listed[0]?.filename).toMatch(
      /^extract\/answer\/dt=\d{4}-\d\d-\d\d\/fetch=\d\d_\d\d\/answer\.parquet$/,
    );

    expect(await rows(`data/${listed[0]?.filename}`)).toEqual([
      {
        id: 1,
        answer: "Bhutan",
        tier: "krillion",
        score: 100,
        players: 256550,
        quip: "Sloth bears.",
      },
      { id: 1, answer: "Canada", tier: "plankton", score: 10, players: 491102, quip: null },
      { id: 1, answer: "Uzbekistan", tier: "deepcut", score: 85, players: 315598, quip: null },
      { id: 2, answer: "$werve", tier: "rare", score: 60, players: 3, quip: null },
      { id: 2, answer: "Çatal", tier: "schooler", score: 30, players: 0, quip: null },
    ]);
    expect(await rows(`data/${listed[1]?.filename}`)).toMatchObject([
      { id: 1, day_number: 166, answers: 3, players: 1063250 },
      { id: 2, answers: 2, players: 3 },
    ]);
  });

  it("never writes the same partition twice", async () => {
    await trigger();
    await trigger();
    const slots = (await rows("fetches.parquet")).map((r) => r.fetch);
    expect(new Set(slots).size).toBe(2);
  });

  it("re-learns the server action's id after Krillion deploys", async () => {
    await trigger();
    krillion.requests.length = 0;
    await trigger();
    expect(krillion.requests).not.toContain("GET /");
    krillion.action = "bbb222";
    expect((await trigger()).status).toBe(200);
  });

  it("reports a failure without scheduling a retry", async () => {
    krillion.broken.add("GET /api/today");
    const res = await trigger();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("returned 500") });
    expect(await pendingAlarm()).toBeNull();
    expect(await rows("files.parquet")).toEqual([]);
  });
});

describe("the hourly fetch", () => {
  it("leaves no retry behind when it works", async () => {
    expect(await stub().runScheduled()).toMatchObject({ status: "ok" });
    expect(await pendingAlarm()).toBeNull();
  });

  it("retries once, five minutes later", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    krillion.broken.add("GET /api/answer-popularity");
    await stub().runScheduled();
    const wait = ((await pendingAlarm()) ?? 0) - Date.now();
    expect(wait).toBeGreaterThan(4.9 * 60_000);
    expect(wait).toBeLessThanOrEqual(5 * 60_000);

    krillion.broken.clear();
    await runDurableObjectAlarm(stub());
    expect(await rows("fetches.parquet")).toMatchObject([
      { trigger: "cron", status: "error" },
      { trigger: "retry", status: "ok", error: null },
    ]);
    expect(await pendingAlarm()).toBeNull();
  });

  it("logs an error and gives up when the retry fails too", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    const error = vi.spyOn(console, "error").mockReturnValue();
    krillion.broken.add("GET /api/today");
    await stub().runScheduled();
    expect(error).not.toHaveBeenCalled();
    await runDurableObjectAlarm(stub());
    expect(error).toHaveBeenCalledOnce();
    expect(await pendingAlarm()).toBeNull();
  });

  it("refuses a snapshot of the wrong day", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    krillion.date = "2020-01-01";
    expect(await stub().runScheduled()).toMatchObject({
      status: "error",
      error: expect.stringContaining("serving 2020-01-01"),
    });
  });
});

describe("caching", () => {
  it("lets the edge keep data forever, and nothing else", async () => {
    await trigger();
    const [file] = await rows("files.parquet");
    const data = await get(`data/${file?.filename}`);
    expect(data.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(data.headers.get("Vary")).toBeNull();
    expect(data.headers.get("Set-Cookie")).toBeNull();
    await data.body?.cancel();

    for (const path of ["files.parquet", "fetches.parquet", "data/missing", "missing"]) {
      const res = await get(path);
      expect(res.headers.get("Cache-Control"), path).toBe("no-store");
      await res.body?.cancel();
    }
  });

  it("serves byte ranges when there's no cache in front to do it", async () => {
    await trigger();
    const [file] = await rows("files.parquet");
    const range = async (Range: string) => get(`data/${file?.filename}`, { headers: { Range } });
    const head = await range("bytes=0-3");
    expect(head.status).toBe(206);
    expect(head.headers.get("Content-Range")).toBe(`bytes 0-3/${file?.bytes}`);
    expect(await head.text()).toBe("PAR1");
    expect(await (await range("bytes=-4")).text()).toBe("PAR1");

    const past = await range("bytes=99999999-");
    expect(past.status).toBe(200);
    expect(past.headers.get("Content-Length")).toBe(String(file?.bytes));
    await past.body?.cancel();
  });
});

describe("derived tables", () => {
  const dt = "2026-12-29";
  type Row = [id: number, answer: string, tier: Tier, players: number];
  async function snapshot(fetch: string, ...answered: Row[]) {
    const filename = `extract/answer/dt=${dt}/fetch=${fetch}/answer.parquet`;
    const db = await getDb(env.DB);
    const [row] = await db
      .insert(fetches)
      .values({ dt, fetch, status: "ok", trigger: "cron", startedAt: "" })
      .returning({ id: fetches.id });
    const answers = answered.map(([id, answer, tier, players]) => {
      return { id, answer, tier, players, score: POINTS[tier], quip: null };
    });
    const body = answersToParquet(answers);
    await env.BUCKET.put(filename, body);
    const fetchId = row?.id ?? 0;
    const file = {
      fetchId,
      tableName: "answer" as const,
      filename,
      bytes: 0,
      rows: answers.length,
    };
    await db.insert(files).values(file);
  }
  const url = (table: string, until: string) =>
    `derived/${table}.parquet?v=1&dt=${dt}&until=${until}`;

  beforeEach(async () => {
    await snapshot("00_50", [1, "b", "rare", 1], [1, "c", "rare", 5], [2, "a", "krillion", 0]);
    await snapshot("01_50", [1, "a", "rare", 2], [1, "b", "deepcut", 4], [2, "a", "krillion", 1]);
    await snapshot("02_50", [1, "a", "rare", 9], [1, "b", "deepcut", 4], [2, "a", "krillion", 1]);
  });

  it("adds up each tier at each snapshot, and stops at `until`", async () => {
    const at = { dt, fetch: "00_50" };
    const found = await rows(url("summary", "01:50"));
    expect(found.filter((r) => r.fetch === "00_50")).toEqual([
      { ...at, id: 1, tier: "rare", score: 60, answers: 2, players: 6, unpicked: 0, unique: 1 },
      {
        ...at,
        id: 2,
        tier: "krillion",
        score: 100,
        answers: 1,
        players: 0,
        unpicked: 1,
        unique: 0,
      },
    ]);
    expect(new Set(found.map((r) => r.fetch))).toEqual(new Set(["00_50", "01_50"]));
  });

  it("follows answers, and says what Krillion changed", async () => {
    const found = await rows(url("answers", "02:50"));
    expect(found.map((r) => [r.fetch, r.id, r.answer, r.players, r.change, r.was])).toEqual([
      ["00_50", 1, "b", 1, null, null],
      ["00_50", 2, "a", 0, null, null],
      ["01_50", 1, "a", 2, "added", null],
      ["01_50", 1, "b", 4, "moved", "rare"],
      ["01_50", 1, "c", 5, "removed", "rare"],
      ["01_50", 2, "a", 1, null, null],
      ["02_50", 1, "a", 9, null, null],
      ["02_50", 1, "b", 4, null, null],
      ["02_50", 2, "a", 1, null, null],
    ]);
  });

  it("shares the work, and doesn't remember that a snapshot wasn't in yet", async () => {
    const path = url("summary", "03:50");
    expect((await get(path)).status).toBe(404);
    await snapshot("03_50", [1, "a", "rare", 10]);
    const both = await Promise.all([rows(path), rows(path)]);
    expect(both[0].at(-1)).toMatchObject({ fetch: "03_50", players: 10 });
    expect(both[1]).toEqual(both[0]);
  });

  it("can be cached, but only once `until` is in", async () => {
    const res = await get(url("summary", "02:50"));
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=14400");
    await res.body?.cancel();
    for (const [path, status] of [
      [url("summary", "03:50"), 404],
      [url("summary", "02:49"), 404],
      [url("nonsense", "02:50"), 404],
      [url("summary", "02:50").replace("v=1", "v=2"), 404],
      [url("summary", "02:50").replace("v=1&", ""), 404],
      [url("summary", "2:50"), 400],
      ["derived/summary.parquet?v=1", 400],
    ] as const) {
      const bad = await get(path);
      expect([bad.status, bad.headers.get("Cache-Control")], path).toEqual([status, "no-store"]);
      await bad.body?.cancel();
    }
  });
});
