import { type QuestionRow, Tier } from "@krillion/api/tables.schema";
import { useDeferredValue, useState } from "react";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { full, signed, TIER_NAMES, VERDICT_COLORS } from "../lib/format.ts";
import { Judged } from "../lib/tiers.ts";

const PAGE = 50;
/** `total` is how many rows match in all, whatever the limit. */
const Row = Judged.extend({ total: z.number() });

export function AnswerTable({
  source,
  questions,
  flow,
  onClearFlow,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text" | "answers" | "players">[];
  /** `from.to`, set by selecting a ribbon in the Sankey. */
  flow: string | null;
  onClearFlow: () => void;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const needle = useDeferredValue(search.trim().toLowerCase());
  const [from, to] = (flow ?? "").split(".").map((t) => Tier.safeParse(t).data);

  // `from` and `to` have been through `Tier`; what's typed in the box goes in as a parameter.
  const result = useRows(
    Row,
    `SELECT *, count(*) OVER () AS total FROM ${source}
     WHERE contains(lower(answer), ?)
       ${from ? `AND tier = '${from}'` : ""} ${to ? `AND earned = '${to}'` : ""}
     ORDER BY players DESC, answer LIMIT ${limit}`,
    [needle],
  );
  const rows = result.data ?? [];
  const total = rows[0]?.total ?? 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          id="answer-search"
          aria-label="Search answers"
          placeholder="Search answers"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(PAGE);
          }}
          className="w-full rounded-md border border-line bg-raised px-3 placeholder:text-muted sm:w-72"
        />
        {from && to && (
          <button
            type="button"
            onClick={onClearFlow}
            className="cursor-pointer rounded-md border border-line px-3 hover:bg-raised"
          >
            {from === to
              ? `${TIER_NAMES[from]}, rightly`
              : `${TIER_NAMES[from]}, picked like ${TIER_NAMES[to]}`}{" "}
            <span aria-hidden>×</span>
            <span className="sr-only">(clear filter)</span>
          </button>
        )}
        <p className="text-sm text-muted">
          {full(total)} {total === 1 ? "answer" : "answers"}
        </p>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-160 text-left">
          <thead className="text-sm text-muted">
            <tr className="[&>th]:py-2 [&>th]:pr-4 [&>th]:font-normal">
              <th>Answer</th>
              <th>Krillion says</th>
              <th>Players say</th>
              <th className="text-right">Off by</th>
              <th className="text-right">Picks</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr
                key={`${a.id} ${a.answer}`}
                className="border-t border-line align-baseline [&>td]:py-2.5 [&>td]:pr-4"
              >
                <td>
                  {a.answer}
                  <span className="block text-sm text-muted">
                    {questions.find((q) => q.id === a.id)?.text}
                  </span>
                </td>
                <td>{TIER_NAMES[a.tier]}</td>
                <td>{TIER_NAMES[a.earned]}</td>
                <td className="text-right whitespace-nowrap tabular-nums">
                  {a.bonus !== 0 && (
                    <span
                      className="mr-2 inline-block size-2.5 rounded-xs"
                      style={{ background: VERDICT_COLORS[a.verdict] }}
                    />
                  )}
                  {signed(a.bonus)}
                </td>
                <td className="text-right tabular-nums">{full(a.players)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.data?.length === 0 && <p className="py-6 text-muted">No answers match.</p>}
      {total > rows.length && (
        <button
          type="button"
          onClick={() => setLimit(limit + 200)}
          className="mt-4 cursor-pointer rounded-md border border-line px-4 hover:bg-raised"
        >
          Show more
        </button>
      )}
    </>
  );
}
