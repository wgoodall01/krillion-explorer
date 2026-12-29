import { z } from "zod";
import { DERIVED_VERSION, FileRow, FollowedRow, SummaryRow } from "../../api/tables.schema.ts";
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

/** Keep the last few results, so asking again is free. A failure isn't kept. */
function remember<T>(keep: number, load: (url: string) => Promise<T>) {
  /** Least recently used first. */
  const results = new Map<string, Promise<T>>();
  return (url: string): Promise<T> => {
    const known = results.get(url);
    const result = known ?? load(url);
    if (!known) result.catch(() => results.delete(url));
    results.delete(url);
    results.set(url, result);
    for (const old of results.keys()) {
      if (results.size <= keep) break;
      results.delete(old);
    }
    return result;
  };
}

/** A snapshot's answers. Two, because the page may be moving from one to another. */
const judged = remember(2, async (url): Promise<Judged[]> => {
  const rows = await download(url, ["id", "answer", "tier", "score", "players"]);
  // Our own file, written from `AnswerRow`s, and too many rows to check each one.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return analysis.judge(rows as analysis.Answer[]);
});

const summaries = remember(2, async (url) => SummaryRow.array().parse(await download(url)));
const followed = remember(2, async (url) => FollowedRow.array().parse(await download(url)));

/** The day so far, as of a snapshot. */
type Until = Pick<Snapshot, "dt" | "fetch">;
const derived = (table: string, { dt, fetch: at }: Until) =>
  `/api/derived/${table}.parquet?v=${DERIVED_VERSION}&dt=${dt}&until=${at.replace("_", ":")}`;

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
  hours: async (until: Until, id: number | null) =>
    analysis.hours(await summaries(derived("summary", until)), id),
  movers: async (until: Until, id: number | null, count: number) =>
    analysis.movers(
      ...(await Promise.all([
        summaries(derived("summary", until)),
        followed(derived("answers", until)),
      ])),
      id,
      count,
    ),
  edits: async (until: Until) =>
    analysis.edits(
      ...(await Promise.all([
        summaries(derived("summary", until)),
        followed(derived("answers", until)),
      ])),
    ),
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
