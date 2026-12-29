import { TIERS } from "../../api/tables.schema.ts";
import { scaleLinear } from "d3-scale";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Answers, type Source, useAnswers } from "../lib/data.ts";
import { compact, full, signed, TIER_COLORS, TIER_ICONS } from "../lib/format.ts";
import { useWidth } from "../lib/hooks.ts";
import { EarnedLabel } from "../Cheating.tsx";
import { TierLabel } from "../TierLabel.tsx";
import { Tooltip } from "./Tooltip.tsx";

const HEIGHT = 640;
/** Room for the axis, which stays put when the plot scrolls. */
const LEFT = 48;
/** Between questions, in pixels. */
const GAP = 16;
/** The narrowest a tier can get before the plot scrolls instead. */
const MIN_STRIP = 16;
/** How close the pointer has to be to a dot, in pixels. */
const REACH = 24;
/**
 * Picked this little, an answer is as rare as any Krillion. Often thousands tie, and the one that
 * `judge` settles on is arbitrary, so the chart gives them all the Krillion's colour.
 */
const RAREST = 1;
const KRILLION = TIERS.indexOf("krillion");

/** log10, with room below 1 for the answers nobody picked. */
const depth = (players: number) => (players === 0 ? -0.5 : Math.log10(players));

/**
 * Answers, sunk to the depth their picks put them at. Each question has a strip for every one of
 * Krillion's tiers, and a dot's colour is the tier its picks earned. The lit box in a strip is
 * where that tier belongs if it follows the question's picks, so every dot outside its strip's
 * box is in the wrong tier. The rarest answers are the exception: see `RAREST`.
 */
export function DepthChart({
  source,
  seed,
  questions,
  flow,
}: {
  source: Source;
  /** For the scatter. */
  seed: number;
  questions: readonly { id: number; text: string }[];
  /** `from.to`, the tiers of the answers to pick out. */
  flow: string | null;
}) {
  const { data: answers } = useAnswers(source, seed);
  const [box, width] = useWidth<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const plot = useMemo(
    () => (answers && width > LEFT ? layout(answers, width - LEFT, flow) : null),
    [answers, width, flow],
  );
  const [hover, setHover] = useState<{ plot: Plot; dot: number; scrolled: number } | null>(null);

  useEffect(() => {
    if (canvas.current && plot) draw(canvas.current, plot);
  }, [plot]);

  // A dot's number only means something in the plot it came from.
  const at = hover && hover.plot === plot ? hover : null;

  return (
    <div ref={box} className="relative" style={{ minHeight: HEIGHT }}>
      {plot && <Axis plot={plot} />}
      {/* On a phone, all seven questions are wider than the screen. */}
      <div
        className="overflow-x-auto overflow-y-hidden"
        style={{ marginLeft: LEFT }}
        onScroll={() => setHover(null)}
      >
        <div
          className="relative"
          style={{ width: plot?.width, height: HEIGHT }}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            if (!plot) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const dot = nearest(plot, e.clientX - rect.left, e.clientY - rect.top);
            const scrolled = e.currentTarget.parentElement?.scrollLeft ?? 0;
            setHover(dot === null ? null : { plot, dot, scrolled });
          }}
        >
          {plot && <Backdrop plot={plot} questions={questions} />}
          <canvas
            ref={canvas}
            className="absolute inset-0"
            style={{ width: plot?.width, height: HEIGHT }}
            role="img"
            aria-label="Each answer's picks, by question and tier. The same numbers are in the table below."
          />
          {at && (
            <span
              className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-ink"
              style={{ left: at.plot.x[at.dot], top: at.plot.y[at.dot] }}
            />
          )}
        </div>
      </div>
      {at && (
        <Tooltip
          at={{ x: LEFT + (at.plot.x[at.dot] ?? 0) - at.scrolled, y: at.plot.y[at.dot] ?? 0 }}
          width={width}
        >
          <Details
            answers={at.plot.answers}
            dot={at.dot}
            question={
              at.plot.ids.length > 1
                ? questions.find((q) => q.id === at.plot.answers.id[at.dot])
                : undefined
            }
          />
        </Tooltip>
      )}
    </div>
  );
}

type Plot = ReturnType<typeof layout>;

function layout(answers: Answers, room: number, flow: string | null) {
  const { id, tier, earned, players, across, lift, length } = answers;
  const tiers = TIERS.map((_, t) => t).filter((t) => tier.includes(t));
  const ids = [...new Set(id)].toSorted((a, b) => a - b);
  const many = ids.length > 1;

  const group = Math.max(room / (ids.length || 1), many ? tiers.length * MIN_STRIP + GAP : 0);
  const gap = many ? GAP : 0;
  const strip = (group - gap) / (tiers.length || 1);
  /** `t` counts strips from the left of the question, and can fall partway across one. */
  const left = (t: number, l: number) => l * group + gap / 2 + t * strip;
  const width = group * ids.length;

  // Above the plot: the question, if there's more than one, then a row of tier icons.
  const icon = Math.min(32, strip * 0.85);
  const wordy = group >= 120;
  const header = many ? (wordy ? 72 : 24) : 0;
  const top = header + 40;
  const bottom = HEIGHT - 14;

  const most = players.reduce((a, b) => Math.max(a, b), 1);
  const least = players.reduce((a, b) => Math.min(a, b), most);
  const scale = scaleLinear()
    .domain([depth(most) + 0.15, depth(least) - (least === 0 ? 0.05 : 0.2)])
    .range([top, bottom]);

  // Dots are drawn a cell at a time: one tier's, that earned another, for one question. The
  // misplaced are drawn last, because they're the point and they're outnumbered.
  const cells = 2 * tiers.length ** 2 * ids.length;
  const starts = new Uint32Array(cells + 1);
  const cell = new Uint16Array(length);
  const x = new Float32Array(length);
  const y = new Float32Array(length);
  const lit = new Uint8Array(length);
  // Where each colour's answers start and stop, for each question.
  const tops = new Float32Array(tiers.length * ids.length).fill(Infinity);
  const bottoms = new Float32Array(tiers.length * ids.length).fill(-Infinity);

  for (let i = 0; i < length; i++) {
    const t = tiers.indexOf(tier[i] ?? 0);
    const e = tiers.indexOf((players[i] ?? 0) <= RAREST ? KRILLION : (earned[i] ?? 0));
    const l = ids.indexOf(id[i] ?? 0);
    const at = scale(depth(players[i] ?? 0));
    const zone = l * tiers.length + e;
    tops[zone] = Math.min(tops[zone] ?? Infinity, at);
    bottoms[zone] = Math.max(bottoms[zone] ?? -Infinity, at);

    x[i] = left(t + 0.08 + 0.84 * (across[i] ?? 0), l);
    // Unpicked answers would be one flat line, so they get a little height.
    y[i] = at - (players[i] === 0 ? 3 + 11 * (lift[i] ?? 0) : 0);
    lit[i] = flow === null || flow === `${TIERS[tier[i] ?? 0]}.${TIERS[earned[i] ?? 0]}` ? 1 : 0;

    const c = (((t === e ? 0 : tiers.length) + e) * tiers.length + t) * ids.length + l;
    cell[i] = c;
    starts[c + 1] = (starts[c + 1] ?? 0) + 1;
  }
  for (let c = 0; c < cells; c++) starts[c + 1] = (starts[c + 1] ?? 0) + (starts[c] ?? 0);
  const next = starts.slice();
  const order = new Uint32Array(length);
  for (let i = 0; i < length; i++) {
    const c = cell[i] ?? 0;
    const place = next[c] ?? 0;
    order[place] = i;
    next[c] = place + 1;
  }

  const zones = ids.flatMap((question, l) => {
    const runs = tiers
      .map((t, i) => ({
        key: `${question}.${t}`,
        color: TIER_COLORS[TIERS[t] ?? "plankton"],
        x: left(i, l),
        top: tops[l * tiers.length + i] ?? Infinity,
        bottom: bottoms[l * tiers.length + i] ?? -Infinity,
      }))
      .filter((run) => run.top <= run.bottom);
    const tied = (bottoms[(l + 1) * tiers.length - 1] ?? 0) >= scale(depth(RAREST));
    // Each zone is a run of answers, and the line between two falls halfway.
    for (const [i, run] of runs.entries()) {
      const below = runs[i + 1];
      if (below) run.bottom = below.top = (run.bottom + below.top) / 2;
      else run.bottom = bottom;
      if (i === 0) run.top = top;
    }
    // Any of the rarest could have been the Krillion, but only one can be, so the tier above is
    // right for them too.
    const above = runs.at(-2);
    if (tied && above) above.bottom = bottom;
    return runs;
  });

  return {
    answers,
    tiers,
    ids,
    scale,
    top,
    bottom,
    width,
    group,
    strip,
    left,
    icon,
    header,
    wordy,
    zones,
    x,
    y,
    lit,
    starts,
    order,
    flow,
  };
}

function draw(canvas: HTMLCanvasElement, plot: Plot) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { tiers, ids, width, strip, starts, order, x, y, lit, flow } = plot;
  canvas.width = width * devicePixelRatio;
  canvas.height = HEIGHT * devicePixelRatio;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const style = getComputedStyle(canvas);
  const many = ids.length > 1;

  // With some dots picked out, the rest are drawn first and left faint.
  for (const pass of flow === null ? [1] : [0, 1]) {
    for (let c = 0; c + 1 < starts.length; c++) {
      const from = starts[c] ?? 0;
      const to = starts[c + 1] ?? 0;
      if (from === to) continue;
      const earned = tiers[Math.floor(c / (tiers.length * ids.length)) % tiers.length] ?? 0;
      const tier = TIERS[tiers[Math.floor(c / ids.length) % tiers.length] ?? 0];
      ctx.fillStyle = style.getPropertyValue(`--color-tier-${TIERS[earned]}`);
      const dense = to - from > 3000;
      // Fainter and smaller the more there are, so 60,000 dots read as density, not a slab.
      const alpha = Math.max(0.25, Math.min(1, (many ? 18 : 25) / Math.sqrt(to - from + 1)));
      ctx.globalAlpha = alpha;
      const radius =
        tier === "krillion"
          ? Math.min(6, Math.max(3, strip * 0.2))
          : (dense ? 1.8 : 3) * (many ? 0.65 : 1);
      for (let n = from; n < to; n++) {
        const i = order[n] ?? 0;
        if (lit[i] !== pass) continue;
        const [cx, cy] = [x[i] ?? 0, y[i] ?? 0];
        if (radius < 1.5) {
          // Too small to tell from a circle, and far quicker.
          ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, 7);
          ctx.fill();
        }
      }
    }
    if (pass === 0) {
      // Faded all together: a canvas can't hold a hue at the opacity each dot would need.
      ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = 0.2;
      ctx.fillRect(0, 0, width, HEIGHT);
      ctx.globalCompositeOperation = "source-over";
    }
  }
}

function nearest({ answers, x, y, lit }: Plot, px: number, py: number): number | null {
  let best: number | null = null;
  let distance = REACH ** 2;
  for (let i = 0; i < x.length; i++) {
    if (lit[i] === 0) continue;
    const d = ((x[i] ?? 0) - px) ** 2 + ((y[i] ?? 0) - py) ** 2;
    // Where dots overlap, the misplaced one is on top.
    if (d < distance || (d === distance && answers.bonus[i] !== 0)) [best, distance] = [i, d];
  }
  return best;
}

/** The depths worth a line, and where they fall. */
function ticks({ scale, top, bottom }: Plot) {
  return [0, 1, 10, 100, 1000, 10_000, 100_000]
    .map((players) => ({ players, y: scale(depth(players)) }))
    .filter(({ y }) => y >= top && y <= bottom);
}

function Axis({ plot }: { plot: Plot }) {
  return (
    <svg width={LEFT} height={HEIGHT} className="absolute top-0 left-0" aria-hidden>
      {ticks(plot).map(({ players, y }) => (
        <text
          key={players}
          x={LEFT - 8}
          y={y}
          dy="0.35em"
          textAnchor="end"
          className="fill-muted text-xs tabular-nums"
        >
          {players < 1000 ? players : compact(players)}
        </text>
      ))}
    </svg>
  );
}

function Backdrop({
  plot,
  questions,
}: {
  plot: Plot;
  questions: readonly { id: number; text: string }[];
}) {
  const { tiers, ids, width, group, strip, left, icon, header, wordy, top, zones } = plot;
  const many = ids.length > 1;
  return (
    <>
      <svg width={width} height={HEIGHT} className="absolute inset-0" aria-hidden>
        {many &&
          ticks(plot).map(({ players, y }) => (
            <line
              key={players}
              x2={width}
              y1={y}
              y2={y}
              className="stroke-line"
              strokeOpacity={0.5}
            />
          ))}
        {zones.map((z, i) => (
          <g key={z.key}>
            <rect
              x={z.x + 1}
              y={z.top + 1}
              width={Math.max(0, strip - 2)}
              height={Math.max(2, z.bottom - z.top - 2)}
              rx={many ? 2 : 4}
              fill={z.color}
              fillOpacity={0.16}
            />
            {!many && i > 0 && <line x2={width} y1={z.top} y2={z.top} className="stroke-line" />}
          </g>
        ))}
        {ids.map((id, l) =>
          tiers.map((t, i) => (
            <image
              key={`${id}.${t}`}
              href={TIER_ICONS[TIERS[t] ?? "plankton"]}
              x={left(i + 0.5, l) - icon / 2}
              y={top - 8 - icon}
              width={icon}
              height={icon}
            />
          )),
        )}
      </svg>
      {many &&
        ids.map((id, l) => (
          <p
            key={id}
            className={`absolute top-0 overflow-hidden text-xs text-muted ${wordy ? "" : "text-center"}`}
            style={{ left: left(0, l), width: group - GAP, maxHeight: header }}
          >
            <span className="font-semibold text-ink">{id}</span>
            {wordy && ` ${questions.find((q) => q.id === id)?.text}`}
          </p>
        ))}
    </>
  );
}

function Details({
  answers,
  dot,
  question,
}: {
  answers: Answers;
  dot: number;
  question: { id: number; text: string } | undefined;
}) {
  const tier = TIERS[answers.tier[dot] ?? 0];
  const earned = TIERS[answers.earned[dot] ?? 0];
  const bonus = answers.bonus[dot] ?? 0;
  const players = answers.players[dot] ?? 0;
  if (!tier || !earned) return null;
  return (
    <>
      <p className="font-semibold">{answers.text(dot)}</p>
      {question && (
        <p className="text-muted">
          {question.id}. {question.text}
        </p>
      )}
      <p className="text-muted">
        {full(players)} {players === 1 ? "pick" : "picks"}, no. {full(answers.rank[dot] ?? 0)}
      </p>
      <p className="text-muted">
        <TierLabel tier={tier} />
        {players <= RAREST && tier !== "krillion" ? (
          <>
            , but as rare as any <TierLabel tier="krillion" />
          </>
        ) : bonus === 0 ? (
          ", rightly"
        ) : (
          <>
            , but picked like <EarnedLabel tier={tier} earned={earned} /> ({signed(bonus)})
          </>
        )}
      </p>
    </>
  );
}
