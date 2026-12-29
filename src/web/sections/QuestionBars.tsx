import { type QuestionRow, Tier, TIERS } from "../../api/tables.schema.ts";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { compact, percent, TIER_COLORS, TIER_NAMES } from "../lib/format.ts";

const Row = z.object({ id: z.number(), tier: Tier, wrong: z.number(), total: z.number() });

/** The share of each question's picks that were in the wrong tier, by the tier they were in. */
export function QuestionBars({
  source,
  questions,
  onSelect,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text" | "answers" | "players">[];
  onSelect: (id: number) => void;
}) {
  const rows = useRows(
    Row,
    `WITH shares AS (
       SELECT id, tier, coalesce(sum(players) FILTER (verdict <> 'right'), 0)
         / sum(sum(players)) OVER (PARTITION BY id)::DOUBLE AS wrong
       FROM ${source} GROUP BY id, tier
     )
     SELECT *, sum(wrong) OVER (PARTITION BY id) AS total FROM shares ORDER BY total DESC, id`,
  );
  const ids = [...new Set(rows.data?.map((row) => row.id))];
  return (
    <ul>
      {ids.map((id) => {
        const q = questions.find((x) => x.id === id);
        const mine = rows.data?.filter((row) => row.id === id) ?? [];
        return (
          <li key={id} className="border-t border-line last:border-b">
            <button
              type="button"
              onClick={() => onSelect(id)}
              className="grid w-full cursor-pointer gap-x-8 gap-y-2 py-4 text-left hover:bg-raised/50 md:grid-cols-[1fr_1fr] md:items-center"
            >
              <span>
                {q?.text}
                <span className="block text-sm text-muted">
                  {compact(q?.answers ?? 0)} answers, {compact(q?.players ?? 0)} picks
                </span>
              </span>
              <span className="flex items-center gap-4">
                <span className="flex h-4 flex-1 gap-0.5 rounded-xs bg-zone">
                  {TIERS.map((tier) => {
                    const wrong = mine.find((row) => row.tier === tier)?.wrong ?? 0;
                    if (wrong === 0) return null;
                    return (
                      <span
                        key={tier}
                        title={`${TIER_NAMES[tier]}: ${percent(wrong)} of picks`}
                        className="rounded-xs"
                        style={{ width: `${wrong * 100}%`, background: TIER_COLORS[tier] }}
                      />
                    );
                  })}
                </span>
                <span className="w-24 text-right tabular-nums">
                  {percent(mine[0]?.total ?? 0)} wrong
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
