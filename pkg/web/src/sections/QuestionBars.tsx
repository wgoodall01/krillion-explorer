import type { QuestionRow } from "@krillion/api/tables.schema";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { compact, percent, VERDICT_COLORS, VERDICT_NAMES } from "../lib/format.ts";

const Row = z.object({
  id: z.number(),
  over: z.number(),
  under: z.number(),
  right: z.number(),
});

/** The share of each question's picks that were overpaid, underpaid or right. */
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
    `SELECT id,
       sum(players) FILTER (verdict = 'over') / sum(players) AS "over",
       sum(players) FILTER (verdict = 'under') / sum(players) AS "under",
       sum(players) FILTER (verdict = 'right') / sum(players) AS "right"
     FROM (SELECT id, verdict, players::DOUBLE AS players FROM ${source})
     GROUP BY id ORDER BY "right"`,
  );
  return (
    <ul>
      {rows.data?.map((row) => {
        const q = questions.find((x) => x.id === row.id);
        return (
          <li key={row.id} className="border-t border-line last:border-b">
            <button
              type="button"
              onClick={() => {
                onSelect(row.id);
                scrollTo({ top: 0 });
              }}
              className="grid w-full cursor-pointer gap-x-8 gap-y-2 py-4 text-left hover:bg-raised/50 md:grid-cols-[1fr_1fr] md:items-center"
            >
              <span>
                {q?.text}
                <span className="block text-sm text-muted">
                  {compact(q?.answers ?? 0)} answers, {compact(q?.players ?? 0)} picks
                </span>
              </span>
              <span className="flex items-center gap-4">
                <span className="flex h-4 flex-1 gap-0.5">
                  {(["over", "under", "right"] as const).map((v) => (
                    <span
                      key={v}
                      title={`${VERDICT_NAMES[v]}: ${percent(row[v])} of picks`}
                      className="basis-0 rounded-xs"
                      style={{ flexGrow: row[v], background: VERDICT_COLORS[v] }}
                    />
                  ))}
                </span>
                <span className="w-24 text-right tabular-nums">{percent(1 - row.right)} wrong</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
