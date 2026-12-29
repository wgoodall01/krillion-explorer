import type { QuestionRow } from "../../api/tables.schema.ts";
import { type Source, useAnalysis } from "../lib/data.ts";
import { full, percent } from "../lib/format.ts";
import { POINTS } from "../lib/tiers.ts";
import { Section } from "../Section.tsx";
import { TierLabel } from "../TierLabel.tsx";

/** Answers only one player gave that still weren't the Krillion, the lowest rated first. */
export function Robberies({
  source,
  seed,
  questions,
}: {
  source: Source;
  /** For the choice among answers that are equally bad. */
  seed: number;
  questions: readonly Pick<QuestionRow, "id" | "text">[];
}) {
  const { data } = useAnalysis("robberies", source, seed, 3);
  const worst = data?.worst[0]?.tier;
  if (!data || !worst) return null;

  return (
    <Section title="Robberies">
      <p className="-mt-3 max-w-2xl text-muted">
        {full(data.unique)} {data.unique === 1 ? "answer" : "answers"} ({percent(data.share)}){" "}
        {data.unique === 1 ? "was" : "were"} unique—the only one of their kind in the whole world.{" "}
        {exact(data.robbed)} of these one-of-one answers didn't get a Krillion.
        {/* A Deep Cut is the next best thing, so not worth a gasp. */}
        {worst !== "deepcut" && (
          <>
            {" "}
            In fact, some did as poorly as <TierLabel tier={worst} />:
          </>
        )}
      </p>
      <ul className="mt-6 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {data.worst.map((a) => (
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
