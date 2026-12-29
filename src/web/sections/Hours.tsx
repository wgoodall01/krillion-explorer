import type { QuestionRow } from "../../api/tables.schema.ts";
import { spanLabel, StepChart } from "../charts/StepChart.tsx";
import { type Snapshot, useTrend } from "../lib/data.ts";
import { compact, finePercent, TIER_COLORS } from "../lib/format.ts";
import { TierLabel } from "../TierLabel.tsx";

/** How the day's players did hour by hour, and the answers that came and went. */
export function Hours({
  snapshot,
  question,
  questions,
}: {
  snapshot: Snapshot;
  /** The one to look at, or null for all of them. */
  question: number | null;
  questions: readonly Pick<QuestionRow, "id" | "text">[];
}) {
  const until = { dt: snapshot.dt, fetch: snapshot.fetch };
  const hours = useTrend("hours", until, question);
  const movers = useTrend("movers", until, question, 9);
  if (hours.isError || movers.isError) {
    return <p className="text-muted">Couldn't load the day so far.</p>;
  }
  if (!hours.data || !movers.data) return <p className="text-muted">Adding up the day…</p>;
  const spans = hours.data;
  if (spans.length < 2) {
    return (
      <p className="max-w-2xl text-muted">
        This is the day's first snapshot, so there's nothing to compare it with yet.
      </p>
    );
  }

  const ranked = spans.toSorted((a, b) => b.points - a.points);
  const [best, worst] = [ranked[0], ranked.at(-1)];
  const outOf = question === null ? questions.length * 100 : 100;
  const what = question === null ? "game" : "answer";
  const score = (points: number) => points.toFixed(question === null ? 0 : 1);
  return (
    <>
      {best && worst && (
        <p className="max-w-2xl text-lg">
          {best.points - worst.points > outOf / 10 ? "Yes" : "A little"}. The average {what} was
          worth {score(best.points)} points at its best, from {spanLabel(best)} ET, and{" "}
          {score(worst.points)} at its worst, from {spanLabel(worst)}.
        </p>
      )}
      <p className="mt-8 mb-2 text-sm text-muted">
        Average points per {what}, out of {outOf}, by when it was played (ET)
      </p>
      <StepChart
        spans={spans}
        values={spans.map((s) => s.points)}
        color="var(--color-ink)"
        label={`Average points per ${what} through the day`}
        height={240}
        axis
        tooltip={(i) => (
          <>
            <p className="font-semibold">{score(spans[i]?.points ?? 0)} points</p>
            <p className="text-muted">{compact(spans[i]?.picks ?? 0)} picks</p>
          </>
        )}
      />
      <details className="mt-3 text-sm text-muted">
        <summary className="cursor-pointer hover:text-ink">Show the numbers</summary>
        <table className="mt-2 text-left tabular-nums">
          <thead>
            <tr>
              <th className="pr-8 font-normal">Played (ET)</th>
              <th className="pr-8 text-right font-normal">Points</th>
              <th className="text-right font-normal">Picks</th>
            </tr>
          </thead>
          <tbody>
            {spans.map((s) => (
              <tr key={s.to} className="border-t border-line text-ink">
                <td className="py-1 pr-8">{spanLabel(s)}</td>
                <td className="pr-8 text-right">{s.points.toFixed(1)}</td>
                <td className="text-right">{compact(s.picks)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>

      {movers.data.movers.length > 0 && (
        <>
          <h3 className="mt-12 text-lg font-semibold">Answers that came and went</h3>
          <p className="mt-1 max-w-2xl text-muted">
            The biggest swings in an answer's share of its question's picks, in order of when each
            one peaked. People play all over the world, so most of this is probably who was awake.
          </p>
          <ul className="mt-6 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {movers.data.movers.map((a) => (
              <li key={`${a.id} ${a.answer}`} className="border-t border-line pt-4">
                {question === null && (
                  <p className="text-sm text-muted">{questions.find((q) => q.id === a.id)?.text}</p>
                )}
                <p className="mt-1 mb-2 flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{a.answer}</span>
                  <span className="shrink-0 text-sm">
                    <TierLabel tier={a.tier} />
                  </span>
                </p>
                <StepChart
                  spans={movers.data.spans}
                  values={a.shares}
                  color={TIER_COLORS[a.tier]}
                  label={`${a.answer}'s share of picks through the day`}
                  height={64}
                  zero
                  tooltip={(i) => (
                    <p className="font-semibold">{finePercent(a.shares[i] ?? 0)} of picks</p>
                  )}
                />
                <p className="mt-2 text-sm text-muted">
                  {finePercent(a.high)} at its peak, {spanLabel(movers.data.spans[a.peak])}.{" "}
                  {finePercent(a.low)} at its lowest.
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
