import { useRows } from "../lib/data.ts";
import { full, signed } from "../lib/format.ts";
import { Judged } from "../lib/tiers.ts";
import { TierLabel } from "../TierLabel.tsx";

const COUNT = 8;

/** The most points handed out by mistake, and the most withheld. */
export function Extremes({ source }: { source: string }) {
  const over = useRows(
    Judged,
    `FROM ${source} WHERE verdict = 'over' AND tier <> 'krillion'
     ORDER BY bonus * players::DOUBLE DESC LIMIT ${COUNT}`,
  );
  const under = useRows(
    Judged,
    `FROM ${source} WHERE verdict = 'under' ORDER BY bonus * players::DOUBLE LIMIT ${COUNT}`,
  );
  return (
    <div className="grid gap-x-12 gap-y-12 md:grid-cols-2">
      <List
        title="Most overrated"
        note="Popular answers rated as if they were rare, by total points given away. Krillions are left out."
        rows={over.data}
      />
      <List
        title="Most underrated"
        note="Rarer answers rated as if they were obvious, by total points withheld."
        rows={under.data}
      />
    </div>
  );
}

function List({
  title,
  note,
  rows,
}: {
  title: string;
  note: string;
  rows: readonly Judged[] | undefined;
}) {
  return (
    <div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-muted">{note}</p>
      <ol className="mt-4">
        {rows?.map((a) => (
          <li
            key={`${a.id} ${a.answer}`}
            className="flex items-baseline justify-between gap-4 border-t border-line py-2.5"
          >
            <span className="min-w-0">
              {a.answer}
              <span className="block text-sm text-muted">
                <TierLabel tier={a.tier} />, picked like <TierLabel tier={a.earned} />
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums">
              {signed(a.bonus)} points
              <span className="block text-sm text-muted">{full(a.players)} picks</span>
            </span>
          </li>
        ))}
      </ol>
      {rows?.length === 0 && <p className="mt-4 text-muted">None here.</p>}
    </div>
  );
}
