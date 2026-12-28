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
