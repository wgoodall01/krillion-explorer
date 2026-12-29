import { TIERS } from "../../api/tables.schema.ts";
import { scaleLinear } from "d3-scale";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Answers, useAnswers } from "../lib/data.ts";
import { compact, full, signed, TIER_COLORS, TIER_ICONS, TIER_NAMES } from "../lib/format.ts";
import { useWidth } from "../lib/hooks.ts";
import { TierLabel } from "../TierLabel.tsx";
import { Tooltip } from "./Tooltip.tsx";

const HEIGHT = 640;
const TOP = 64;
const LEFT = 48;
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
 * Answers, sunk to the depth their picks put them at. Columns are Krillion's tiers, with a
 * strip in each for every question, and a dot's colour is the tier its picks earned. The lit box
 * in a strip is where that tier belongs if it follows the question's picks, so every dot outside
 * its strip's box is in the wrong tier. The rarest answers are the exception: see `RAREST`.
 */
export function DepthChart({
  source,
  questions,
  flow,
}: {
  source: string;
  questions: readonly { id: number; text: string }[];
  /** `from.to`, the tiers of the answers to pick out. */
  flow: string | null;
}) {
  const { data: answers } = useAnswers(source);
  const [box, width] = useWidth<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const plot = useMemo(
    () => (answers && width > 0 ? layout(answers, width, flow) : null),
    [answers, width, flow],
  );
  const [hover, setHover] = useState<{ plot: Plot; dot: number } | null>(null);

  useEffect(() => {
    if (canvas.current && plot) draw(canvas.current, plot, width);
  }, [plot, width]);

  // A dot's number only means something in the plot it came from.
  const dot = hover && hover.plot === plot ? hover.dot : null;

  return (
    <div
      ref={box}
      className="relative"
      style={{ height: HEIGHT }}
      onPointerLeave={() => setHover(null)}
      onPointerMove={(e) => {
        if (!plot) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const near = nearest(plot, e.clientX - rect.left, e.clientY - rect.top);
        setHover(near === null ? null : { plot, dot: near });
      }}
    >
      {plot && <Backdrop plot={plot} width={width} />}
      <canvas
        ref={canvas}
        className="absolute inset-0"
        style={{ width, height: HEIGHT }}
        role="img"
        aria-label="Each answer's picks by tier. The same numbers are in the table below."
      />
      {plot && dot !== null && (
        <>
          <span
            className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-ink"
            style={{ left: plot.x[dot], top: plot.y[dot] }}
          />
          <Tooltip at={{ x: plot.x[dot] ?? 0, y: plot.y[dot] ?? 0 }} width={width}>
            <Details
              answers={plot.answers}
              dot={dot}
              question={
                plot.lanes.length > 1
                  ? questions.find((q) => q.id === plot.answers.id[dot])
                  : undefined
              }
            />
          </Tooltip>
        </>
      )}
    </div>
  );
}

type Plot = ReturnType<typeof layout>;

function layout(answers: Answers, width: number, flow: string | null) {
  const { id, tier, earned, players, across, lift, length } = answers;
  const tiers = TIERS.map((_, t) => t).filter((t) => tier.includes(t));
  const lanes = [...new Set(id)].toSorted((a, b) => a - b);
  const bottom = HEIGHT - (lanes.length > 1 ? 24 : 14);

  const most = players.reduce((a, b) => Math.max(a, b), 1);
  const least = players.reduce((a, b) => Math.min(a, b), most);
  const scale = scaleLinear()
    .domain([depth(most) + 0.15, depth(least) - (least === 0 ? 0.05 : 0.2)])
    .range([TOP, bottom]);

  const column = (width - LEFT) / (tiers.length || 1);
  const gap = lanes.length > 1 ? Math.min(12, column * 0.1) : 0;
  const lane = (column - gap) / (lanes.length || 1);
  const left = (t: number, l: number) => LEFT + t * column + gap / 2 + l * lane;

  // Dots are drawn a cell at a time: one tier's, that earned another, for one question. The
  // misplaced are drawn last, because they're the point and they're outnumbered.
  const cells = 2 * tiers.length ** 2 * lanes.length;
  const starts = new Uint32Array(cells + 1);
  const cell = new Uint16Array(length);
  const x = new Float32Array(length);
  const y = new Float32Array(length);
  const lit = new Uint8Array(length);
  // Where each colour's answers start and stop, for each question.
  const tops = new Float32Array(tiers.length * lanes.length).fill(Infinity);
  const bottoms = new Float32Array(tiers.length * lanes.length).fill(-Infinity);

  for (let i = 0; i < length; i++) {
    const t = tiers.indexOf(tier[i] ?? 0);
    const e = tiers.indexOf((players[i] ?? 0) <= RAREST ? KRILLION : (earned[i] ?? 0));
    const l = lanes.indexOf(id[i] ?? 0);
    const at = scale(depth(players[i] ?? 0));
    const zone = l * tiers.length + e;
    tops[zone] = Math.min(tops[zone] ?? Infinity, at);
    bottoms[zone] = Math.max(bottoms[zone] ?? -Infinity, at);

    x[i] = left(t, 0.08 + l + 0.84 * (across[i] ?? 0));
    // Unpicked answers would be one flat line, so they get a little height.
    y[i] = at - (players[i] === 0 ? 3 + 11 * (lift[i] ?? 0) : 0);
    lit[i] = flow === null || flow === `${TIERS[tier[i] ?? 0]}.${TIERS[earned[i] ?? 0]}` ? 1 : 0;

    const c = (((t === e ? 0 : tiers.length) + e) * tiers.length + t) * lanes.length + l;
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

  const zones = lanes.flatMap((question, l) => {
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
      if (i === 0) run.top = TOP;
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
    lanes,
    scale,
    bottom,
    column,
    lane,
    left,
    zones,
    x,
    y,
    lit,
    starts,
    order,
    flow,
  };
}

function draw(canvas: HTMLCanvasElement, plot: Plot, width: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  canvas.width = width * devicePixelRatio;
  canvas.height = HEIGHT * devicePixelRatio;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  const style = getComputedStyle(canvas);
  const { tiers, lanes, lane, starts, order, x, y, lit, flow } = plot;
  const many = lanes.length > 1;

  // With some dots picked out, the rest are drawn first and left faint.
  for (const pass of flow === null ? [1] : [0, 1]) {
    for (let c = 0; c + 1 < starts.length; c++) {
      const from = starts[c] ?? 0;
      const to = starts[c + 1] ?? 0;
      if (from === to) continue;
      const earned = tiers[Math.floor(c / (tiers.length * lanes.length)) % tiers.length] ?? 0;
      const tier = TIERS[tiers[Math.floor(c / lanes.length) % tiers.length] ?? 0];
      ctx.fillStyle = style.getPropertyValue(`--color-tier-${TIERS[earned]}`);
      const dense = to - from > 3000;
      // Fainter and smaller the more there are, so 60,000 dots read as density, not a slab.
      const alpha = Math.max(0.25, Math.min(1, (many ? 18 : 25) / Math.sqrt(to - from + 1)));
      ctx.globalAlpha = alpha;
      const radius =
        tier === "krillion"
          ? Math.min(6, Math.max(3, lane * 0.2))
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

function Backdrop({ plot, width }: { plot: Plot; width: number }) {
  const { tiers, lanes, scale, bottom, column, lane, left, zones } = plot;
  const many = lanes.length > 1;
  const ticks = [0, 1, 10, 100, 1000, 10_000, 100_000].filter((t) => {
    const y = scale(depth(t));
    return y >= TOP && y <= bottom;
  });
  return (
    <svg width={width} height={HEIGHT} className="absolute inset-0" aria-hidden>
      {ticks.map((t) => (
        <g key={t}>
          {many && (
            <line
              x1={LEFT}
              x2={width}
              y1={scale(depth(t))}
              y2={scale(depth(t))}
              className="stroke-line"
              strokeOpacity={0.5}
            />
          )}
          <text
            x={LEFT - 8}
            y={scale(depth(t))}
            dy="0.35em"
            textAnchor="end"
            className="fill-muted text-xs tabular-nums"
          >
            {t < 1000 ? t : compact(t)}
          </text>
        </g>
      ))}
      {zones.map((z, i) => (
        <g key={z.key}>
          <rect
            x={z.x + (many ? 0.5 : 1)}
            y={z.top + 1}
            width={Math.max(0, lane - (many ? 1 : 2))}
            height={Math.max(2, z.bottom - z.top - 2)}
            rx={many ? 2 : 4}
            fill={z.color}
            fillOpacity={0.16}
          />
          {!many && i > 0 && (
            <line x1={LEFT} x2={width} y1={z.top} y2={z.top} className="stroke-line" />
          )}
        </g>
      ))}
      {tiers.map((t, i) => {
        const tier = TIERS[t];
        const middle = LEFT + (i + 0.5) * column;
        if (!tier) return null;
        return (
          <g key={t}>
            <image href={TIER_ICONS[tier]} x={middle - 16} y={0} width={32} height={32} />
            <text
              x={middle}
              y={50}
              textAnchor="middle"
              fill={TIER_COLORS[tier]}
              className={`font-semibold ${column < 80 ? "text-xs" : ""}`}
            >
              {TIER_NAMES[tier]}
            </text>
            {many &&
              lanes.map((question, l) =>
                // On a phone there's only room for the ends.
                lane < 14 && l > 0 && l < lanes.length - 1 ? null : (
                  <text
                    key={question}
                    x={left(i, l + 0.5)}
                    y={HEIGHT - 6}
                    textAnchor="middle"
                    className="fill-muted text-xs tabular-nums"
                  >
                    {question}
                  </text>
                ),
              )}
          </g>
        );
      })}
    </svg>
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
            , but picked like <TierLabel tier={earned} /> ({signed(bonus)})
          </>
        )}
      </p>
    </>
  );
}
