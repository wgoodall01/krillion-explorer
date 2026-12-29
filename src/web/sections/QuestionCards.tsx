import type { QuestionRow } from "../../api/tables.schema.ts";
import { useEffect, useRef } from "react";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { percent } from "../lib/format.ts";

/** `id` is null for all the questions together. */
const Row = z.object({ id: z.number().nullable(), wrong: z.number() });

/** Radio buttons in a row that scrolls sideways: every question, or just one. */
export function QuestionCards({
  source,
  questions,
  selected,
  onSelect,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text">[];
  selected: number | null;
  onSelect: (id: number | null) => void;
}) {
  const rows = useRows(
    Row,
    `SELECT id,
       coalesce(sum(players) FILTER (verdict <> 'right'), 0) / sum(players)::DOUBLE AS wrong
     FROM ${source} GROUP BY ROLLUP (id)`,
  );
  const row = useRef<HTMLDivElement>(null);

  // The choice can come from a link or from further down the page, so bring its card into view.
  // Not scrollIntoView, which would scroll the page as well.
  useEffect(() => {
    const card = row.current?.querySelector(`input[value="${selected ?? ""}"]`)?.closest("label");
    if (!row.current || !card) return;
    row.current.scrollTo({
      left: card.offsetLeft - (row.current.clientWidth - card.offsetWidth) / 2,
      behavior: "smooth",
    });
  }, [selected]);

  const cards = [{ id: null, text: "All seven questions" }, ...questions];
  return (
    <div
      ref={row}
      role="radiogroup"
      aria-label="Question"
      className="relative -mx-4 flex gap-2 overflow-x-auto px-4 py-1 sm:-mx-6 sm:px-6"
    >
      {cards.map(({ id, text }) => {
        const wrong = rows.data?.find((r) => r.id === id)?.wrong;
        return (
          <label
            key={id}
            className="flex w-44 shrink-0 cursor-pointer flex-col justify-between gap-3 rounded-md border border-line p-3 text-sm text-muted hover:bg-raised has-checked:border-ink has-checked:bg-raised has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input
              type="radio"
              name="question"
              value={id ?? ""}
              className="sr-only"
              checked={selected === id}
              onChange={() => onSelect(id)}
            />
            <span>
              {id !== null && `${id}. `}
              {text}
            </span>
            <span className="tabular-nums">
              {wrong === undefined ? "\u00a0" : `${percent(wrong)} wrong`}
            </span>
          </label>
        );
      })}
    </div>
  );
}
