import { Tier } from "../../api/tables.schema.ts";
import { z } from "zod";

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
export const Verdict = z.enum(["over", "under", "right"]);
export type Verdict = z.infer<typeof Verdict>;

/** A row of `judged_all`, less the snapshot it came from. See `init_sql.ts`. */
export const Judged = z.object({
  id: z.number(),
  answer: z.string(),
  players: z.number(),
  /** 1 is the question's most-picked answer. */
  rank: z.number(),
  tier: Tier,
  /** The tier it would have if tiers were handed out by picks. */
  earned: Tier,
  /** Points scored beyond what `earned` is worth. */
  bonus: z.number(),
  verdict: Verdict,
});
export type Judged = z.infer<typeof Judged>;
