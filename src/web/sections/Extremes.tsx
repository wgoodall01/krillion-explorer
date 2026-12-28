import { useRows } from "../lib/data.ts";
import { full, signed, TIER_NAMES, VERDICT_COLORS } from "../lib/format.ts";
import { Judged } from "../lib/tiers.ts";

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
        title="Most overpaid"
        note="Popular answers paid as if they were rare, by total points given away. Krillions are left out."
        color={VERDICT_COLORS.over}
        rows={over.data}
      />
      <List
        title="Most underpaid"
        note="Rarer answers paid as if they were obvious, by total points withheld."
        color={VERDICT_COLORS.under}
        rows={under.data}
      />
    </div>
  );
}

function List({
  title,
  note,
  color,
  rows,
}: {
  title: string;
  note: string;
  color: string;
  rows: readonly Judged[] | undefined;
}) {
  return (
    <div>
      <h3 className="flex items-center gap-2 text-lg font-semibold">
        <span className="size-3 rounded-xs" style={{ background: color }} />
        {title}
      </h3>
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
                {TIER_NAMES[a.tier]}, picked like {TIER_NAMES[a.earned]}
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
