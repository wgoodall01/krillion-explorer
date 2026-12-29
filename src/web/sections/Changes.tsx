import { type Snapshot, useJudged, useAnalysis } from "../lib/data.ts";
import { compact, full, timeLabel } from "../lib/format.ts";
import { TierLabel } from "../TierLabel.tsx";

/** What moved between the day's first snapshot and this one. */
export function Changes({ first, latest }: { first: Snapshot; latest: Snapshot }) {
  if (first.fetch === latest.fetch) {
    return (
      <p className="max-w-2xl text-muted">
        This is the day's first snapshot, so there's nothing to compare it with yet.
      </p>
    );
  }
  return <Comparison first={first} latest={latest} />;
}

function Comparison({ first, latest }: { first: Snapshot; latest: Snapshot }) {
  // Loaded first so that a failed download is only a hole in this section.
  const before = useJudged(first);
  const after = useJudged(latest);
  if (before.isError || after.isError) {
    return <p className="text-muted">Couldn't load the day's first snapshot.</p>;
  }
  if (!before.data || !after.data) return <p className="text-muted">Comparing…</p>;
  return <Moves first={first} latest={latest} />;
}

function Moves({ first, latest }: { first: Snapshot; latest: Snapshot }) {
  const { data: total } = useAnalysis("changes", first.answer, latest.answer, 20);
  if (!total) return <p className="text-muted">Comparing…</p>;

  return (
    <>
      <p className="max-w-2xl text-lg">
        Between {timeLabel(first.fetch)} and {timeLabel(latest.fetch)} ET,{" "}
        {total.moved === 0 ? "no" : full(total.moved)} {total.moved > 1 ? "answers" : "answer"}{" "}
        changed tier while {compact(total.picks)} more picks came in.
      </p>
      <ul className="mt-4 max-w-2xl">
        {total.moves.map((a) => (
          <li
            key={`${a.id} ${a.answer}`}
            className="flex justify-between gap-4 border-t border-line py-2"
          >
            <span>{a.answer}</span>
            <span className="text-muted">
              <TierLabel tier={a.was} /> to <TierLabel tier={a.now} />
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
