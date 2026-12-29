import type { QuestionRow } from "../../api/tables.schema.ts";
import { CheatingMark } from "../Cheating.tsx";
import { useRows } from "../lib/data.ts";
import { full, ordinal, TIER_ICONS } from "../lib/format.ts";
import { Judged } from "../lib/tiers.ts";

/** Each question's one 100-point answer, and how many answers were picked less. */
export function Krillions({
  source,
  questions,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text" | "answers" | "players">[];
}) {
  const rows = useRows(Judged, `FROM ${source} WHERE tier = 'krillion' ORDER BY id`);
  return (
    <>
      <p className="mb-6 max-w-2xl text-muted">
        One answer per question is worth the full 100 points. If that meant the rarest, each would
        come last.
        <CheatingMark />
      </p>
      <ul className="grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {rows.data?.map((a) => {
          const q = questions.find((x) => x.id === a.id);
          const of = q?.answers ?? a.rank;
          return (
            <li key={a.id} className="border-t border-line pt-4">
              <p className="text-sm text-muted">{q?.text}</p>
              <p className="mt-2 flex items-center gap-2 font-display text-3xl leading-none text-tier-krillion">
                <img src={TIER_ICONS.krillion} alt="" className="size-8" />
                {a.answer}
              </p>
              <p className="mt-2">
                {ordinal(a.rank)} most picked of {full(of)}
              </p>
              <p className="text-sm text-muted">
                {full(a.players)} picks. {a.rank === 1 ? "Nothing" : `Only ${full(a.rank - 1)}`} got
                more.
              </p>
            </li>
          );
        })}
      </ul>
    </>
  );
}
