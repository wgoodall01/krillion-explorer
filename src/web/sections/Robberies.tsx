import { type QuestionRow, TIERS } from "../../api/tables.schema.ts";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { full, percent } from "../lib/format.ts";
import { Judged, POINTS } from "../lib/tiers.ts";
import { Section } from "../Section.tsx";
import { TierLabel } from "../TierLabel.tsx";

const Totals = z.object({
  /** Answers that exactly one player gave. */
  unique: z.number(),
  /** Those, as a share of the answers anyone gave. */
  share: z.number().nullable(),
  /** The share of those that weren't the Krillion. */
  robbed: z.number().nullable(),
});

/** Answers only one player gave that still weren't the Krillion, the lowest rated first. */
export function Robberies({
  source,
  questions,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text">[];
}) {
  const totals = useRows(
    Totals,
    `SELECT count(*) FILTER (players = 1) AS "unique",
       count(*) FILTER (players = 1) / nullif(count(*) FILTER (players > 0), 0) AS share,
       count(*) FILTER (players = 1 AND tier <> 'krillion')
         / nullif(count(*) FILTER (players = 1), 0) AS robbed
     FROM ${source}`,
  );
  const tiers = TIERS.map((tier) => `'${tier}'`).join(", ");
  // Within a tier, take one from each question before a second from any. The hash is a shuffle
  // that comes out the same every time.
  const rows = useRows(
    Judged,
    `FROM ${source} WHERE players = 1 AND tier <> 'krillion'
     ORDER BY list_position([${tiers}], tier::VARCHAR),
       row_number() OVER (PARTITION BY tier, id ORDER BY hash(answer)), id
     LIMIT 3`,
  );
  const [total] = totals.data ?? [];
  const worst = rows.data?.[0]?.tier;
  if (!total || !worst) return null;

  return (
    <Section title="Robberies">
      <p className="-mt-3 max-w-2xl text-muted">
        {full(total.unique)} {total.unique === 1 ? "answer" : "answers"} (
        {percent(total.share ?? 0)}) {total.unique === 1 ? "was" : "were"} unique—the only one of
        their kind in the whole world. {exact(total.robbed ?? 0)} of these one-of-one answers didn't
        get a Krillion.
        {/* A Deep Cut is the next best thing, so not worth a gasp. */}
        {worst !== "deepcut" && (
          <>
            {" "}
            In fact, some did as poorly as <TierLabel tier={worst} />:
          </>
        )}
      </p>
      <ul className="mt-6 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {rows.data?.map((a) => (
          <li key={`${a.id} ${a.answer}`} className="border-t border-line pt-4">
            <p className="text-sm text-muted">{questions.find((q) => q.id === a.id)?.text}</p>
            <p className="mt-2 font-display text-3xl leading-none">{a.answer}</p>
            <p className="mt-2">
              Rated <TierLabel tier={a.tier} />, for {POINTS[a.tier]} points
            </p>
            <p className="text-sm text-muted">Robbed of {POINTS.krillion - POINTS[a.tier]}.</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Two decimals, rounded down, so it only says 100% when it was every last one. */
const exact = (share: number) =>
  share === 1 ? "100%" : `${(Math.floor(share * 10_000) / 100).toFixed(2)}%`;
