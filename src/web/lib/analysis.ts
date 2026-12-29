import {
  type AnswerRow,
  type FollowedRow,
  type SummaryRow,
  type Tier,
  TIERS,
} from "../../api/tables.schema.ts";
import type { Judged } from "./tiers.ts";

/**
 * Everything the page works out from a snapshot. Pure functions, which `worker.ts` runs.
 *
 * The same snapshot always gives the same page: every sort settles its ties, down to the answer's
 * text and its question, and anything that looks random comes from `seedFrom`.
 */

export type Answer = Pick<AnswerRow, "id" | "answer" | "tier" | "score" | "players">;

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Settles any tie: most picked first, then by name, then by question. */
const tiebreak = (a: Judged, b: Judged) =>
  b.players - a.players || compare(a.answer, b.answer) || a.id - b.id;
const place = (tier: Tier) => TIERS.indexOf(tier);
/** `part / whole`, or 0 of nothing. */
const share = (part: number, whole: number) => (whole === 0 ? 0 : part / whole);

function sum<T>(rows: readonly T[], value: (row: T) => number): number {
  let total = 0;
  for (const row of rows) total += value(row);
  return total;
}

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

const byQuestion = <T extends { id: number }>(rows: readonly T[]) =>
  [...groupBy(rows, (row) => row.id)].toSorted(([a], [b]) => a - b);

/** The picks in the wrong tier. */
const misplaced = (rows: readonly Judged[]) =>
  sum(rows, (a) => (a.verdict === "right" ? 0 : a.players));

/**
 * Hand the tiers out again, by picks.
 *
 * Within a question, line the answers up twice: by picks, and by Krillion's own scores. The
 * nth most-picked answer earns the tier of the nth in Krillion's order. That keeps every tier
 * the size Krillion made it, so any difference is about which answers, not how many.
 *
 * Ties on picks are lined up in Krillion's order. Half of all answers have no picks at all, so
 * ties are common, and this settles every one of them in Krillion's favour.
 *
 * `krillion_sql.ts` has the same thing in SQL, for people to download. Change both together.
 */
export function judge(answers: readonly Answer[]): Judged[] {
  return byQuestion(answers).flatMap(([, rows]) => {
    const byScore = rows.toSorted((a, b) => a.score - b.score || compare(a.answer, b.answer));
    // Sorting is stable, so ties stay in Krillion's order.
    const byPicks = byScore.toSorted((a, b) => b.players - a.players);
    return byPicks.map(({ id, answer, tier, score, players }, i): Judged => {
      const deserved = byScore[i] ?? { tier, score };
      const bonus = score - deserved.score;
      const verdict = bonus > 0 ? "over" : bonus < 0 ? "under" : "right";
      return { id, answer, players, rank: i + 1, tier, earned: deserved.tier, bonus, verdict };
    });
  });
}

/** The share of picks, and of distinct answers, in the wrong tier. */
export function summary(rows: readonly Judged[]) {
  return {
    picks: share(
      misplaced(rows),
      sum(rows, (a) => a.players),
    ),
    answers: share(rows.filter((a) => a.verdict !== "right").length, rows.length),
    unpicked: rows.filter((a) => a.players === 0).length,
  };
}

/**
 * The share of each question's picks that are in the wrong tier, by the tier Krillion gave them.
 * The worst question is first.
 */
export function wrongByQuestion(rows: readonly Judged[]) {
  return byQuestion(rows)
    .map(([id, mine]) => {
      const picks = sum(mine, (a) => a.players);
      const tiers = TIERS.map((tier) => ({
        tier,
        wrong: share(misplaced(mine.filter((a) => a.tier === tier)), picks),
      }));
      return { id, total: share(misplaced(mine), picks), tiers };
    })
    .toSorted((a, b) => b.total - a.total || a.id - b.id);
}

/** Every answer Krillion put in `from` that its picks put in `to`. */
export type Flow = {
  from: Tier;
  to: Tier;
  verdict: Judged["verdict"];
  value: number;
  answers: number;
  picks: number;
  /** The most-picked few. */
  examples: string;
};

/** Sized by picks. Otherwise every tier is the same size, shared equally by its answers. */
export function flows(rows: readonly Judged[], byPicks: boolean): Flow[] {
  return [...groupBy(rows, (a) => a.tier)].flatMap(([from, mine]) =>
    [...groupBy(mine, (a) => a.earned)].map(([to, group]) => {
      const picks = sum(group, (a) => a.players);
      return {
        from,
        to,
        verdict: group[0]?.verdict ?? "right",
        value: byPicks ? picks : group.length / mine.length,
        answers: group.length,
        picks,
        examples: group
          .toSorted(tiebreak)
          .slice(0, 3)
          .map((a) => a.answer)
          .join(", "),
      };
    }),
  );
}

const points = (a: Judged) => a.bonus * a.players;

/** The most points handed out by mistake, and the most withheld. */
export function extremes(rows: readonly Judged[], count: number) {
  return {
    over: rows
      .filter((a) => a.verdict === "over" && a.tier !== "krillion")
      .toSorted((a, b) => points(b) - points(a) || tiebreak(a, b))
      .slice(0, count),
    under: rows
      .filter((a) => a.verdict === "under")
      .toSorted((a, b) => points(a) - points(b) || tiebreak(a, b))
      .slice(0, count),
  };
}

/** Each question's 100-point answer. */
export const krillions = (rows: readonly Judged[]) =>
  rows.filter((a) => a.tier === "krillion").toSorted((a, b) => a.id - b.id || tiebreak(a, b));

/** Answers only one player gave, and the lowest rated of those that weren't the Krillion. */
export function robberies(rows: readonly Judged[], seed: number, count: number) {
  const unique = rows.filter((a) => a.players === 1);
  const robbed = unique.filter((a) => a.tier !== "krillion");
  // Within a tier, take one from each question before a second from any. The hash is a shuffle
  // that comes out the same all day.
  const worst = [...groupBy(robbed, (a) => `${a.tier} ${a.id}`).values()]
    .flatMap((group) =>
      group
        .map((a) => ({ a, order: hash(a.answer, seed) }))
        .toSorted((x, y) => x.order - y.order || tiebreak(x.a, y.a))
        .map(({ a }, turn) => ({ a, turn })),
    )
    .toSorted((x, y) => place(x.a.tier) - place(y.a.tier) || x.turn - y.turn || x.a.id - y.a.id)
    .slice(0, count)
    .map(({ a }) => a);
  return {
    unique: unique.length,
    /** Those, as a share of the answers anyone gave. */
    share: share(unique.length, rows.filter((a) => a.players > 0).length),
    /** The share of those that weren't the Krillion. */
    robbed: share(robbed.length, unique.length),
    worst,
  };
}

/** `HH_MM` as minutes since midnight. */
export const minutes = (fetch: string) => Number(fetch.slice(0, 2)) * 60 + Number(fetch.slice(3));

/** The picks between two snapshots. The first span of a day starts at midnight. */
export type Span = { from: string; to: string };

/** Two snapshots closer than this, from a manual fetch, count as one. */
const SHORTEST = 30;

function spansOf(fetches: readonly string[]): Span[] {
  const ends: string[] = [];
  for (const fetch of [...new Set(fetches)].toSorted(compare)) {
    // The later one, so the last snapshot always counts.
    if (minutes(fetch) - minutes(ends.at(-1) ?? "00_00") < SHORTEST) ends.pop();
    ends.push(fetch);
  }
  return ends.map((to, i) => ({ from: ends[i - 1] ?? "00_00", to }));
}

/** How a running total grew over each span. */
const growth = (spans: readonly Span[], totals: ReadonlyMap<string, number>) =>
  spans.map(({ from, to }) => (totals.get(to) ?? 0) - (totals.get(from) ?? 0));

/** One question's running totals by snapshot. */
function runningTotals(rows: readonly SummaryRow[], value: (row: SummaryRow) => number) {
  const by = new Map<string, number>();
  for (const row of rows) by.set(row.fetch, (by.get(row.fetch) ?? 0) + value(row));
  return by;
}

/**
 * How well people did over each span: what an average pick scored, added up over the questions. So
 * for all seven it's an average game, out of 700.
 */
export function hours(rows: readonly SummaryRow[], id: number | null) {
  const spans = spansOf(rows.map((row) => row.fetch));
  const questions = byQuestion(rows)
    .filter(([question]) => id === null || question === id)
    .map(([, mine]) => ({
      picks: growth(
        spans,
        runningTotals(mine, (row) => row.players),
      ),
      points: growth(
        spans,
        runningTotals(mine, (row) => row.players * row.score),
      ),
    }));
  return spans.map((span, i) => ({
    ...span,
    picks: sum(questions, (q) => q.picks[i] ?? 0),
    points: sum(questions, (q) => share(q.points[i] ?? 0, q.picks[i] ?? 0)),
  }));
}
export type Hour = ReturnType<typeof hours>[number];

/** The answers whose share of their question's picks swung the most, in order of when they peaked. */
export function movers(
  summaries: readonly SummaryRow[],
  answers: readonly FollowedRow[],
  id: number | null,
  count: number,
) {
  const spans = spansOf(summaries.map((row) => row.fetch));
  if (spans.length < 3) return { spans, movers: [] };
  const picks = new Map(
    byQuestion(summaries).map(([q, mine]) => [
      q,
      growth(
        spans,
        runningTotals(mine, (r) => r.players),
      ),
    ]),
  );
  const mine = answers.filter((a) => id === null || a.id === id);
  const found = [...groupBy(mine, (a) => `${a.id} ${a.answer}`).values()].flatMap((rows) => {
    const last = rows.at(-1);
    if (!last || last.fetch !== spans.at(-1)?.to) return [];
    const whole = picks.get(last.id) ?? [];
    const grew = growth(spans, new Map(rows.map((a) => [a.fetch, a.players])));
    const shares = grew.map((n, i) => share(n, whole[i] ?? 0));
    const [high, low] = [Math.max(...shares), Math.min(...shares)];
    // Chance alone moves a share by about its square root, so that's what a swing is measured in.
    const swing = share(high - low, Math.sqrt(sum(shares, (s) => s) / shares.length));
    const { answer, tier } = last;
    return [{ id: last.id, answer, tier, shares, high, low, peak: shares.indexOf(high), swing }];
  });
  return {
    spans,
    movers: found
      .toSorted((a, b) => b.swing - a.swing || compare(a.answer, b.answer) || a.id - b.id)
      .slice(0, count)
      .toSorted((a, b) => a.peak - b.peak || compare(a.answer, b.answer) || a.id - b.id),
  };
}
export type Mover = ReturnType<typeof movers>["movers"][number];

/** Each time Krillion changed its answers, and how many picks came in while we watched. */
export function edits(summaries: readonly SummaryRow[], answers: readonly FollowedRow[]) {
  const picks = runningTotals(summaries, (row) => row.players);
  const fetches = [...picks.keys()].toSorted(compare);
  const [first = "", last = ""] = [fetches[0], fetches.at(-1)];
  const changed = groupBy(
    answers.filter((a) => a.change !== null),
    (a) => a.fetch,
  );
  return {
    first,
    last,
    picks: (picks.get(last) ?? 0) - (picks.get(first) ?? 0),
    edits: fetches.flatMap((to, i) => {
      const rows = changed.get(to);
      if (!rows) return [];
      const moved = rows
        .filter((a) => a.change === "moved")
        .toSorted((a, b) => b.players - a.players || compare(a.answer, b.answer) || a.id - b.id);
      return [
        {
          from: fetches[i - 1] ?? "00_00",
          to,
          added: rows.filter((a) => a.change === "added").length,
          removed: rows.filter((a) => a.change === "removed").length,
          moved: moved.map(({ id, answer, was, tier }) => ({ id, answer, was, now: tier })),
        },
      ];
    }),
  };
}

export type SortKey = "answer" | "tier" | "earned" | "bonus" | "players" | "share";
export type Search = {
  /** The question to look in, or null for all of them. */
  id: number | null;
  /** Lowercase text to look for. */
  text: string;
  from: Tier | undefined;
  to: Tier | undefined;
  sort: SortKey;
  desc: boolean;
  limit: number;
};
/** `share` is of its question's picks. */
export type Found = Judged & { share: number };

/** One page of the answer table, and how many answers match in all. */
export function search(rows: readonly Judged[], by: Search): { total: number; rows: Found[] } {
  const picks = new Map(byQuestion(rows).map(([id, mine]) => [id, sum(mine, (a) => a.players)]));
  const matches = rows
    .filter(
      (a) =>
        (by.id === null || a.id === by.id) &&
        (by.from === undefined || a.tier === by.from) &&
        (by.to === undefined || a.earned === by.to) &&
        a.answer.toLowerCase().includes(by.text),
    )
    .map((a): Found => ({ ...a, share: share(a.players, picks.get(a.id) ?? 0) }));

  const direction = by.desc ? -1 : 1;
  const sorted = (order: (a: Found, b: Found) => number) =>
    matches.toSorted((a, b) => direction * order(a, b) || tiebreak(a, b));

  let page: Found[];
  if (by.sort === "answer") {
    // Worked out once each, not at every comparison.
    const plain = new Map(matches.map((a) => [a, withoutAccents(a.answer)]));
    page = sorted((a, b) => compare(plain.get(a) ?? "", plain.get(b) ?? ""));
  } else {
    const value = SORTS[by.sort];
    page = sorted((a, b) => value(a) - value(b));
  }
  return { total: matches.length, rows: page.slice(0, by.limit) };
}

const SORTS: Record<Exclude<SortKey, "answer">, (a: Found) => number> = {
  tier: (a) => place(a.tier),
  earned: (a) => place(a.earned),
  // By size, whichever way it's off.
  bonus: (a) => Math.abs(a.bonus),
  players: (a) => a.players,
  share: (a) => a.share,
};

const withoutAccents = (text: string) =>
  text.toLowerCase().normalize("NFD").replaceAll(/\p{M}/gu, "");

/**
 * What the depth chart draws, a column at a time: there can be over 100,000 answers, and arrays of
 * numbers can leave the worker without being copied. Tiers are their place in TIERS.
 */
export function columns(rows: readonly Judged[], seed: number) {
  // One long string and where each answer ends, which is far quicker to copy than many strings.
  let end = 0;
  const ends = Uint32Array.from(rows, (a) => (end += a.answer.length));
  // The scatter comes from the answer's name, so it keeps its place from hour to hour.
  const hashes = Uint32Array.from(rows, (a) => hash(a.answer, seed));
  return {
    length: rows.length,
    id: Uint16Array.from(rows, (a) => a.id),
    tier: Uint8Array.from(rows, (a) => place(a.tier)),
    earned: Uint8Array.from(rows, (a) => place(a.earned)),
    players: Uint32Array.from(rows, (a) => a.players),
    rank: Uint32Array.from(rows, (a) => a.rank),
    /** Points scored beyond what its picks earned: above 0 is overrated. */
    bonus: Int16Array.from(rows, (a) => a.bonus),
    /** Two unrelated numbers from 0 to 1. */
    across: Float32Array.from(hashes, (h) => (h & 0xffff) / 0x10000),
    lift: Float32Array.from(hashes, (h) => (h >>> 16) / 0x10000),
    text: rows.map((a) => a.answer).join(""),
    ends,
  };
}

/** The seed for a day's randomness: 32 bits of the SHA-256 of its questions, end to end. */
export async function seedFrom(questions: readonly { id: number; text: string }[]) {
  const text = questions
    .toSorted((a, b) => a.id - b.id)
    .map((q) => q.text)
    .join("");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new DataView(digest).getUint32(0);
}

/** 32 bits of FNV-1a, stirred so that every bit depends on the seed and every character. */
function hash(text: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
