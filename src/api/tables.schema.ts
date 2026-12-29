import { z } from "zod";

/**
 * The shapes both sides agree on. Imports nothing but zod, so the SPA can import it
 * without pulling the Worker's module graph into the browser bundle.
 */

/** Krillion's tiers, shallowest (most obvious) first. */
export const TIERS = ["plankton", "tooclever", "schooler", "rare", "deepcut", "krillion"] as const;
export const Tier = z.enum(TIERS);
export type Tier = z.infer<typeof Tier>;

/** One row of `extract/answer`. `id` is the question number, so it joins to `question.id`. */
export type AnswerRow = {
  id: number;
  answer: string;
  tier: Tier;
  score: number;
  players: number;
  quip: string | null;
};

/** One row of `extract/question`. Natural key: (dt, id). */
export type QuestionRow = {
  id: number;
  text: string;
  day_number: number;
  revision: string;
  answers: number;
  players: number;
  counts_as_of: Date;
};

export const TABLES = ["question", "answer"] as const;
export type TableName = (typeof TABLES)[number];

export const FetchStatus = z.enum(["running", "ok", "error"]);
export type FetchStatus = z.infer<typeof FetchStatus>;

/** One row of `/api/files.parquet`. */
export const FileRow = z.object({
  filename: z.string(),
  table_name: z.enum(TABLES),
  dt: z.string(),
  fetch: z.string(),
  bytes: z.number(),
  rows: z.number(),
});
export type FileRow = z.infer<typeof FileRow>;

/**
 * Raise this whenever what's in a derived table changes. It's in their URLs as `v`, so nobody gets
 * an old one out of a cache, and the Worker only answers to the current one.
 */
export const DERIVED_VERSION = 1;

/** One row of `/api/derived/summary.parquet`: a question's tier, at one snapshot. */
export const SummaryRow = z.object({
  dt: z.string(),
  fetch: z.string(),
  id: z.number(),
  tier: Tier,
  /** What the tier is worth. */
  score: z.number(),
  answers: z.number(),
  /** Picks so far, like `players` everywhere else. */
  players: z.number(),
  /** Answers nobody has picked, and answers exactly one player has. */
  unpicked: z.number(),
  unique: z.number(),
});
export type SummaryRow = z.infer<typeof SummaryRow>;

/** One row of `/api/derived/answers.parquet`: an answer worth following, at one snapshot. */
export const FollowedRow = z.object({
  dt: z.string(),
  fetch: z.string(),
  id: z.number(),
  answer: z.string(),
  tier: Tier,
  score: z.number(),
  players: z.number(),
  /** What Krillion did to it since the snapshot before. */
  change: z.enum(["added", "removed", "moved"]).nullable(),
  /** The tier it had before that. */
  was: Tier.nullable(),
});
export type FollowedRow = z.infer<typeof FollowedRow>;
