import { type Snapshot, useTrend } from "../lib/data.ts";
import { compact, full, timeLabel } from "../lib/format.ts";
import { TierLabel } from "../TierLabel.tsx";

const SHOWN = 20;

/** Each time Krillion changed its answers or their tiers, from the day's first snapshot on. */
export function Changes({ snapshot }: { snapshot: Snapshot }) {
  const { data, isError } = useTrend("edits", { dt: snapshot.dt, fetch: snapshot.fetch });
  if (isError) return <p className="text-muted">Couldn't load the day so far.</p>;
  if (!data) return <p className="text-muted">Comparing…</p>;
  const { first, last, picks, edits } = data;
  if (first === last) {
    return (
      <p className="max-w-2xl text-muted">
        This is the day's first snapshot, so there's nothing to compare it with yet.
      </p>
    );
  }
  const period = `Between ${timeLabel(first)} and ${timeLabel(last)} ET`;
  return (
    <>
      <p className="max-w-2xl text-lg">
        {edits.length === 0
          ? `${period}, ${compact(picks)} more picks came in, and Krillion didn't change a thing.`
          : `${period}, ${compact(picks)} more picks came in, and Krillion changed its answers ${edits.length === 1 ? "once" : `${edits.length} times`}.`}
      </p>
      {edits.map(({ from, to, added, removed, moved }) => (
        <div key={to} className="mt-8 max-w-2xl">
          <h3 className="text-lg font-semibold">
            {timeLabel(from)} to {timeLabel(to)}
          </h3>
          <p className="mt-1 text-muted">
            {[
              added > 0 && `${full(added)} added`,
              removed > 0 && `${full(removed)} removed`,
              moved.length > 0 && `${full(moved.length)} moved to another tier`,
            ]
              .filter(Boolean)
              .join(", ")}
            {moved.length > SHOWN && `. The ${SHOWN} most picked of those:`}
          </p>
          <ul className="mt-4">
            {moved.slice(0, SHOWN).map((a) => (
              <li
                key={`${a.id} ${a.answer}`}
                className="flex justify-between gap-4 border-t border-line py-2"
              >
                <span>{a.answer}</span>
                <span className="text-muted">
                  {a.was && <TierLabel tier={a.was} />} to <TierLabel tier={a.now} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}
