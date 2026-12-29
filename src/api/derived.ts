import { DurableObject } from "cloudflare:workers";
import { and, asc, eq, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db/client.ts";
import { fetches, files } from "./db/schema.ts";
import { compare, readColumns, toParquet } from "./parquet.ts";
import type { AnswerRow, FollowedRow, SummaryRow, Tier } from "./tables.schema.ts";

/**
 * Tables worked out from a day's snapshots, so that nobody has to download them all to see a trend.
 *
 * Nothing here is stored. The answer for a `dt` and `until` never changes, so the cache in front of
 * the Worker keeps it. To add something, add it here and raise `DERIVED_VERSION`.
 */

/** Which snapshots: a day's, up to `until`, which has to be one of them. */
export const Period = z.object({
  dt: z.iso.date(),
  /** `HH:MM`, Eastern. */
  until: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
export type Period = z.infer<typeof Period>;

type Snapshot = { fetch: string; filename: string };

/** Oldest first, or `null` if there's no snapshot at `until`, which may only mean not yet. */
async function snapshotsOf(env: Env, { dt, until }: Period): Promise<Snapshot[] | null> {
  const last = until.replace(":", "_");
  const db = await getDb(env.DB);
  const found = await db
    .select({ fetch: fetches.fetch, filename: files.filename })
    .from(files)
    .innerJoin(fetches, eq(files.fetchId, fetches.id))
    .where(and(eq(files.tableName, "answer"), eq(fetches.dt, dt), lte(fetches.fetch, last)))
    .orderBy(asc(fetches.fetch));
  return found.at(-1)?.fetch === last ? found : null;
}

type Column = Exclude<keyof AnswerRow, "quip">;
type Columns<K extends Column> = { [C in K]: AnswerRow[C][] };

async function read<K extends Column>(
  env: Env,
  { filename }: Snapshot,
  columns: readonly K[],
): Promise<Columns<K>> {
  const object = await env.BUCKET.get(filename);
  if (!object) throw new Error(`${filename} is listed but missing`);
  // Our own file, written from `AnswerRow`s.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return (await readColumns(await object.arrayBuffer(), columns)) as Columns<K>;
}

/** Each question's tiers, at each snapshot. */
async function summary(env: Env, dt: string, snapshots: readonly Snapshot[]) {
  const rows: SummaryRow[] = [];
  for (const snapshot of snapshots) {
    // One at a time: a Worker has 128 MB, and each of these has 300,000 answers.
    // eslint-disable-next-line no-await-in-loop
    const a = await read(env, snapshot, ["id", "tier", "score", "players"]);
    const groups = new Map<string, SummaryRow>();
    for (const [i, id] of a.id.entries()) {
      const [tier, score, players] = [a.tier[i], a.score[i] ?? 0, a.players[i] ?? 0];
      if (!tier) continue;
      const key = `${id} ${tier} ${score}`;
      let row = groups.get(key);
      if (!row) {
        const { fetch } = snapshot;
        row = { dt, fetch, id, tier, score, answers: 0, players: 0, unpicked: 0, unique: 0 };
        groups.set(key, row);
      }
      row.answers += 1;
      row.players += players;
      if (players === 0) row.unpicked += 1;
      if (players === 1) row.unique += 1;
    }
    rows.push(...[...groups.values()].toSorted((x, y) => x.id - y.id || x.score - y.score));
  }
  return toParquet(rows, [
    ["dt", "STRING"],
    ["fetch", "STRING"],
    ["id", "INT32"],
    ["tier", "STRING"],
    ["score", "INT32"],
    ["answers", "INT32"],
    ["players", "INT32"],
    ["unpicked", "INT32"],
    ["unique", "INT32"],
  ]);
}

/** How many of each question's answers to follow. */
const FOLLOWED = 100;

const TEXT = ["id", "answer", "tier", "score", "players"] as const;
type Answers = Columns<(typeof TEXT)[number]>;

/**
 * Each question's most-picked answers as of the last snapshot, at every snapshot. Also any answer
 * that Krillion added, removed or moved to another tier, at the first snapshot to show it.
 */
async function answers(env: Env, dt: string, snapshots: readonly Snapshot[]) {
  const rows: FollowedRow[] = [];
  const last = snapshots.at(-1);
  const top = last ? mostPicked(await read(env, last, TEXT)) : [];
  let before: Answers | null = null;
  for (const snapshot of snapshots) {
    // eslint-disable-next-line no-await-in-loop -- one at a time, as above.
    const now: Answers = await read(env, snapshot, TEXT);
    const mine = new Map<string, FollowedRow>();
    const add = (from: Answers, i: number, change: FollowedRow["change"], was: Tier | null) => {
      const [id, answer, tier] = [from.id[i], from.answer[i], from.tier[i]];
      if (id === undefined || answer === undefined || !tier) return;
      const [score, players] = [from.score[i] ?? 0, from.players[i] ?? 0];
      const { fetch } = snapshot;
      mine.set(`${id} ${answer}`, { dt, fetch, id, answer, tier, score, players, change, was });
    };
    for (const wanted of top) {
      const i = find(now, wanted);
      if (i !== null) add(now, i, null, null);
    }
    if (before) edits(before, now, add);
    rows.push(...[...mine.values()].toSorted((a, b) => a.id - b.id || compare(a.answer, b.answer)));
    before = now;
  }
  return toParquet(rows, [
    ["dt", "STRING"],
    ["fetch", "STRING"],
    ["id", "INT32"],
    ["answer", "STRING"],
    ["tier", "STRING"],
    ["score", "INT32"],
    ["players", "INT32"],
    ["change", "STRING"],
    ["was", "STRING"],
  ]);
}

type Key = { id: number; answer: string };

function mostPicked(a: Answers): Key[] {
  const questions = new Map<number, number[]>();
  for (const [i, id] of a.id.entries()) {
    const places = questions.get(id);
    if (places) places.push(i);
    else questions.set(id, [i]);
  }
  // The files are in order of answer and sorting is stable, so ties go by name.
  return [...questions].flatMap(([id, places]) =>
    places
      .toSorted((i, j) => (a.players[j] ?? 0) - (a.players[i] ?? 0))
      .slice(0, FOLLOWED)
      .map((i) => ({ id, answer: a.answer[i] ?? "" })),
  );
}

/** The order `answersToParquet` puts answers in, which everything below relies on. */
const order = (a: Answers, i: number, id: number, answer: string) =>
  (a.id[i] ?? Infinity) - id || compare(a.answer[i] ?? "", answer);

/** Where an answer is, by binary search. */
function find(a: Answers, { id, answer }: Key): number | null {
  let [low, high] = [0, a.id.length];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (order(a, middle, id, answer) < 0) low = middle + 1;
    else high = middle;
  }
  return low < a.id.length && order(a, low, id, answer) === 0 ? low : null;
}

/** Walk two snapshots side by side, and report where they differ in more than picks. */
function edits(
  before: Answers,
  now: Answers,
  report: (from: Answers, i: number, change: FollowedRow["change"], was: Tier | null) => void,
) {
  let [i, j] = [0, 0];
  while (i < before.id.length || j < now.id.length) {
    const id = now.id[j];
    const way = id === undefined ? -1 : order(before, i, id, now.answer[j] ?? "");
    if (way < 0) {
      report(before, i, "removed", before.tier[i] ?? null);
      i++;
    } else if (way > 0) {
      report(now, j, "added", null);
      j++;
    } else {
      if (before.tier[i] !== now.tier[j]) report(now, j, "moved", before.tier[i] ?? null);
      i++;
      j++;
    }
  }
}

const TABLES = { summary, answers };
export const DerivedTable = z.enum(["summary", "answers"]);
export type DerivedTable = z.infer<typeof DerivedTable>;

/**
 * Works out one table, for one period. Its own object for each, so visitors who ask for the same
 * one at once share the work, and nobody holds up the `Fetcher`.
 *
 * It's a Durable Object for the CPU time: a day takes seconds, and a plain request may only get
 * 10 ms. It stores nothing.
 */
export class Deriver extends DurableObject<Env> {
  private _result: Promise<ArrayBuffer | null> | null = null;

  /** The file, or `null` if there's no snapshot at `until`. */
  async run(table: DerivedTable, period: Period): Promise<ArrayBuffer | null> {
    if (!this._result) {
      const result = this._derive(table, period);
      this._result = result;
      // A finished table never changes, so keep it for as long as we're in memory: the cache in
      // front may miss again. If it failed, or the snapshot wasn't in yet, look again next time.
      const forget = () => {
        this._result = null;
      };
      result.then((file) => file ?? forget(), forget);
    }
    return this._result;
  }

  private async _derive(table: DerivedTable, period: Period): Promise<ArrayBuffer | null> {
    const snapshots = await snapshotsOf(this.env, period);
    return snapshots && TABLES[table](this.env, period.dt, snapshots);
  }
}
