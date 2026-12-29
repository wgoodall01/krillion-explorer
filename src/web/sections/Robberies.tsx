import { type QuestionRow, TIERS } from "../../api/tables.schema.ts";
import { useRows } from "../lib/data.ts";
import { Judged, POINTS } from "../lib/tiers.ts";
import { Section } from "../Section.tsx";
import { TierLabel } from "../TierLabel.tsx";

/** Answers only one person gave that still weren't the Krillion, the worst paid first. */
export function Robberies({
  source,
  questions,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text">[];
}) {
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
  if (!rows.data?.length) return null;
  return (
    <Section
      title="Robbed"
      intro="Only one player gave each of these answers, and Krillion still didn't pay the full 100."
    >
      <ul className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {rows.data.map((a) => (
          <li key={`${a.id} ${a.answer}`} className="border-t border-line pt-4">
            <p className="text-sm text-muted">{questions.find((q) => q.id === a.id)?.text}</p>
            <p className="mt-2 font-display text-3xl leading-none">{a.answer}</p>
            <p className="mt-2">
              <TierLabel tier={a.tier} />, for {POINTS[a.tier]} points
            </p>
            <p className="text-sm text-muted">Robbed of {POINTS.krillion - POINTS[a.tier]}.</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}
