import { z } from "zod";
import { FileRow } from "../../api/tables.schema.ts";
import * as analysis from "./analysis.ts";
import { readParquet } from "./parquet.ts";
import type { Judged } from "./tiers.ts";

/** Downloads, decodes and analyses snapshots, off the page's own thread. */

/** One fetch of one day, and where its files are. */
export type Snapshot = { dt: string; fetch: string; answer: string; question: string };

const Question = z.object({
  id: z.number(),
  text: z.string(),
  answers: z.number(),
  players: z.number(),
});
export type Question = z.infer<typeof Question>;

/** Some answers: a snapshot's file, and the one question to look at, or null for all of them. */
export type Source = { url: string; id: number | null };

/** A snapshot that's ready to ask about, by its answers' URL. `seed` is for its randomness. */
export type Loaded = { url: string; questions: Question[]; seed: number };

const TIMEOUT_MS = 60_000;

async function download(url: string, columns?: string[]) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return readParquet(await res.arrayBuffer(), columns);
}

/** How many snapshots to hold on to. The page compares two, and may be moving to another. */
const KEEP = 3;
/** By URL, least recently used first. */
const snapshots = new Map<string, Promise<Judged[]>>();

function judged(url: string): Promise<Judged[]> {
  const rows = snapshots.get(url) ?? load(url);
  snapshots.delete(url);
  snapshots.set(url, rows);
  for (const old of snapshots.keys()) {
    if (snapshots.size <= KEEP) break;
    snapshots.delete(old);
  }
  return rows;
}

async function load(url: string): Promise<Judged[]> {
  try {
    const rows = await download(url, ["id", "answer", "tier", "score", "players"]);
    // Our own file, written from `AnswerRow`s, and too many rows to check each one.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    return analysis.judge(rows as analysis.Answer[]);
  } catch (error) {
    // So that asking again tries again.
    snapshots.delete(url);
    throw error;
  }
}

async function answers({ url, id }: Source): Promise<Judged[]> {
  const rows = await judged(url);
  return id === null ? rows : rows.filter((a) => a.id === id);
}

/** What the page can ask for. See `ask` in `data.ts`. */
const methods = {
  /** Every snapshot there is, newest first. */
  async snapshots(): Promise<Snapshot[]> {
    const found = new Map<string, Partial<Snapshot> & Pick<Snapshot, "dt" | "fetch">>();
    for (const file of FileRow.array().parse(await download("/api/files.parquet"))) {
      const key = `${file.dt} ${file.fetch}`;
      const { dt, fetch: at } = file;
      const url = `/api/data/${file.filename}`;
      found.set(key, { ...(found.get(key) ?? { dt, fetch: at }), [file.table_name]: url });
    }
    return [...found]
      .toSorted(([a], [b]) => (a < b ? 1 : -1))
      .flatMap(([, { dt, fetch: at, answer, question }]) =>
        answer && question ? [{ dt, fetch: at, answer, question }] : [],
      );
  },
  /** Get a whole snapshot ready. */
  async open({ answer, question }: Snapshot): Promise<Loaded> {
    const [rows] = await Promise.all([
      download(question, ["id", "text", "answers", "players"]),
      judged(answer),
    ]);
    const questions = z
      .array(Question)
      .parse(rows)
      .toSorted((a, b) => a.id - b.id);
    return { url: answer, questions, seed: await analysis.seedFrom(questions) };
  },
  /** Get a snapshot's answers ready, and return their URL. */
  async load(url: string) {
    await judged(url);
    return url;
  },
  summary: async (source: Source) => analysis.summary(await answers(source)),
  wrongByQuestion: async (source: Source) => analysis.wrongByQuestion(await answers(source)),
  flows: async (source: Source, byPicks: boolean) => analysis.flows(await answers(source), byPicks),
  extremes: async (source: Source, count: number) =>
    analysis.extremes(await answers(source), count),
  krillions: async (source: Source) => analysis.krillions(await answers(source)),
  robberies: async (source: Source, seed: number, count: number) =>
    analysis.robberies(await answers(source), seed, count),
  columns: async (source: Source, seed: number) => analysis.columns(await answers(source), seed),
  search: async (url: string, by: analysis.Search) => analysis.search(await judged(url), by),
  changes: async (first: string, latest: string, count: number) =>
    analysis.changes(...(await Promise.all([judged(first), judged(latest)])), count),
};
export type Methods = typeof methods;

export type Request = { call: number; method: keyof Methods; args: unknown[] };
export type Response =
  | { call: number; result: unknown }
  | { call: number; error: { name: string; message: string } };

addEventListener("message", (event: MessageEvent<Request>) => {
  void respond(event.data);
});

async function respond({ call, method, args }: Request) {
  try {
    // `ask` has checked the arguments against the method.
    // eslint-disable-next-line typescript/no-unsafe-type-assertion
    const run = methods[method] as (...args: unknown[]) => Promise<unknown>;
    const result = await run(...args);
    const buffers = Object.values(result ?? {}).flatMap((value: unknown) =>
      ArrayBuffer.isView(value) && value.buffer instanceof ArrayBuffer ? [value.buffer] : [],
    );
    postMessage({ call, result } satisfies Response, { transfer: buffers });
  } catch (error) {
    const { name, message } = error instanceof Error ? error : new Error(String(error));
    postMessage({ call, error: { name, message } } satisfies Response);
  }
}
