import { Tier } from "../../api/tables.schema.ts";
import { z } from "zod";
import { type Snapshot, useJudged, useRows } from "../lib/data.ts";
import { compact, full, timeLabel } from "../lib/format.ts";
import { TierLabel } from "../TierLabel.tsx";

const Move = z.object({ id: z.number(), answer: z.string(), was: Tier, now: Tier });
const Totals = z.object({ moved: z.number(), picks: z.number() });

/** What moved between the day's first snapshot and this one. */
export function Changes({ first, latest }: { first: Snapshot; latest: Snapshot }) {
  if (first.fetch === latest.fetch) {
    return (
      <p className="max-w-2xl text-muted">
        This is the day's first snapshot, so there's nothing to compare it with yet.
      </p>
    );
  }
  return <Loader first={first} latest={latest} />;
}

function Loader({ first, latest }: { first: Snapshot; latest: Snapshot }) {
  const before = useJudged(first);
  const after = useJudged(latest);
  if (before.isError || after.isError) {
    return <p className="text-muted">Couldn't load the day's first snapshot.</p>;
  }
  if (!before.data || !after.data) return <p className="text-muted">Comparing…</p>;
  return (
    <Comparison
      joined={`${before.data} a JOIN ${after.data} b USING (id, answer)`}
      first={first}
      latest={latest}
    />
  );
}

function Comparison({
  joined,
  first,
  latest,
}: {
  /** The two snapshots side by side: `a` is the earlier. */
  joined: string;
  first: Snapshot;
  latest: Snapshot;
}) {
  const totals = useRows(
    Totals,
    `SELECT count(*) FILTER (a.tier <> b.tier) AS moved,
       sum(b.players) - sum(a.players) AS picks
     FROM ${joined}`,
  );
  const moves = useRows(
    Move,
    `SELECT id, answer, a.tier AS was, b.tier AS now FROM ${joined}
     WHERE a.tier <> b.tier ORDER BY b.players DESC LIMIT 20`,
  );
  const [total] = totals.data ?? [];
  if (!total) return <p className="text-muted">Comparing…</p>;

  return (
    <>
      <p className="max-w-2xl text-lg">
        Between {timeLabel(first.fetch)} and {timeLabel(latest.fetch)} ET,{" "}
        {total.moved === 0 ? "no" : full(total.moved)} {total.moved > 1 ? "answers" : "answer"}{" "}
        changed tier while {compact(total.picks)} more picks came in.
      </p>
      <ul className="mt-4 max-w-2xl">
        {moves.data?.map((a) => (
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
