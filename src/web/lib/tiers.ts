import type { Tier } from "../../api/tables.schema.ts";

/** What each tier is worth. */
export const POINTS: Record<Tier, number> = {
  plankton: 10,
  tooclever: 15,
  schooler: 30,
  rare: 60,
  deepcut: 85,
  krillion: 100,
};

/** "over" scored more than its popularity earned, "under" less. */
export type Verdict = "over" | "under" | "right";

/** An answer, and what its picks earned it. See `judge`. */
export type Judged = {
  /** The question's number. */
  id: number;
  answer: string;
  players: number;
  /** 1 is the question's most-picked answer. */
  rank: number;
  tier: Tier;
  /** The tier it would have if tiers were handed out by picks. */
  earned: Tier;
  /** Points scored beyond what `earned` is worth. */
  bonus: number;
  verdict: Verdict;
};
