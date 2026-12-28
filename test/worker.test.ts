import { zstdDecompressSync } from "node:zlib";
import { reset, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { parquetReadObjects } from "hyparquet";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate } from "../src/api/db/client.ts";
import { partitionFor } from "../src/api/time.ts";
import { fakeKrillion } from "./fake_krillion.ts";

/** Native zstd: `hyparquet-compressors` compiles WASM on import, which workerd forbids. */
const compressors = { ZSTD: (input: Uint8Array) => new Uint8Array(zstdDecompressSync(input)) };

const today = () => partitionFor(new Date()).dt;
const stub = () => exports.Fetcher.getByName("krillion");
const get = (path: string, init?: RequestInit) =>
  exports.default.fetch(new Request(`https://x.test/api/${path}`, init));
const rows = async (path: string) =>
  parquetReadObjects({ file: await (await get(path)).arrayBuffer(), compressors });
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
    const files = await rows("files.parquet");
    expect(files).toMatchObject([
      { table_name: "answer", dt: today(), rows: 5 },
      { table_name: "question", dt: today(), rows: 2 },
    ]);
    expect(files[0]?.filename).toMatch(
      /^extract\/answer\/dt=\d{4}-\d\d-\d\d\/fetch=\d\d_\d\d\/answer\.parquet$/,
    );

    expect(await rows(`data/${files[0]?.filename}`)).toEqual([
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
    expect(await rows(`data/${files[1]?.filename}`)).toMatchObject([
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
