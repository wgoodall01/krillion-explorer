import { type QuestionRow, Tier, TIERS } from "../../api/tables.schema.ts";
import { useDeferredValue, useState } from "react";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import { finePercent, full, signed } from "../lib/format.ts";
import { Judged } from "../lib/tiers.ts";
import { Select } from "../Select.tsx";
import { EarnedLabel } from "../Cheating.tsx";
import { TierLabel } from "../TierLabel.tsx";

const PAGE = 50;
/** `total` is how many rows match in all, whatever the limit. `share` is of its question's picks. */
const Row = Judged.extend({ total: z.number(), share: z.number() });

const byTier = (column: "tier" | "earned") =>
  `list_position(['${TIERS.join("', '")}'], ${column}::VARCHAR)`;

type Column = {
  label: string;
  /** What to sort on. */
  sql: string;
  /** The way round that a first click sorts. */
  desc: boolean;
  number?: true;
};
// By size, whichever way it's off, so the worst calls come first.
const OFF_BY: Column = { label: "Off by", sql: "abs(bonus)", desc: true, number: true };
const COLUMNS: Column[] = [
  { label: "Answer", sql: "strip_accents(lower(answer))", desc: false },
  { label: "Krillion says", sql: byTier("tier"), desc: true },
  { label: "Players say", sql: byTier("earned"), desc: true },
  OFF_BY,
  { label: "Picks", sql: "players", desc: true, number: true },
  { label: "% picked", sql: "share", desc: true, number: true },
];

export function AnswerTable({
  source,
  questions,
  selected,
  flow,
  onClearFlow,
}: {
  source: string;
  questions: readonly Pick<QuestionRow, "id" | "text" | "answers" | "players">[];
  /** The question the rest of the page is about, which the dropdown starts from. */
  selected: number | null;
  /** `from.to`, set by selecting a ribbon in the Sankey. */
  flow: string | null;
  onClearFlow: () => void;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [sort, setSort] = useState({ by: OFF_BY, desc: OFF_BY.desc });
  // The dropdown's choice lasts until the page moves to another question.
  const [choice, setChoice] = useState({ page: selected, id: selected });
  const id = choice.page === selected ? choice.id : selected;
  const needle = useDeferredValue(search.trim().toLowerCase());
  const [from, to] = (flow ?? "").split(".").map((t) => Tier.safeParse(t).data);

  // `from` and `to` have been through `Tier`; what's typed in the box goes in as a parameter.
  const result = useRows(
    Row,
    `SELECT *, count(*) OVER () AS total
     FROM (
       SELECT *, players / sum(players) OVER (PARTITION BY id)::DOUBLE AS share FROM ${source}
     )
     WHERE contains(lower(answer), ?) ${id === null ? "" : `AND id = ${id}`}
       ${from ? `AND tier = '${from}'` : ""} ${to ? `AND earned = '${to}'` : ""}
     ORDER BY ${sort.by.sql} ${sort.desc ? "DESC" : "ASC"}, players DESC, answer, id
     LIMIT ${limit}`,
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
        <Select
          label="Question"
          value={id === null ? "" : String(id)}
          onChange={(value) => {
            setChoice({ page: selected, id: value === "" ? null : Number(value) });
            setLimit(PAGE);
          }}
          options={[
            ["", "All seven questions"],
            ...questions.map((q): [string, string] => [String(q.id), `${q.id}. ${q.text}`]),
          ]}
        />
        {from && to && (
          <button
            type="button"
            onClick={onClearFlow}
            className="cursor-pointer rounded-md border border-line px-3 hover:bg-raised"
          >
            <TierLabel tier={from} />
            {from === to ? (
              ", rightly "
            ) : (
              <>
                , picked like <EarnedLabel tier={from} earned={to} />{" "}
              </>
            )}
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
            <tr>
              {COLUMNS.map((column) => {
                const sorted = sort.by === column;
                return (
                  <th
                    key={column.label}
                    aria-sort={sorted ? (sort.desc ? "descending" : "ascending") : undefined}
                    className={`pr-4 font-normal ${column.number ? "text-right" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSort({
                          by: column,
                          desc: sorted ? !sort.desc : column.desc,
                        });
                        setLimit(PAGE);
                      }}
                      className={`cursor-pointer whitespace-nowrap hover:text-ink ${sorted ? "text-ink" : ""}`}
                    >
                      {column.label}
                      {sorted && <span aria-hidden> {sort.desc ? "↓" : "↑"}</span>}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => {
              const question = questions.find((q) => q.id === a.id);
              return (
                <tr
                  key={`${a.id} ${a.answer}`}
                  className="border-t border-line align-baseline [&>td]:py-2.5 [&>td]:pr-4"
                >
                  <td>
                    {a.answer}
                    {id === null && (
                      <span className="block text-sm text-muted">{question?.text}</span>
                    )}
                  </td>
                  <td>
                    <TierLabel tier={a.tier} />
                  </td>
                  <td>
                    <EarnedLabel tier={a.tier} earned={a.earned} link />
                  </td>
                  <td className="text-right whitespace-nowrap tabular-nums">{signed(a.bonus)}</td>
                  <td className="text-right tabular-nums">{full(a.players)}</td>
                  <td className="text-right tabular-nums">{finePercent(a.share)}</td>
                </tr>
              );
            })}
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
