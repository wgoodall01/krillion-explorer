import { TIERS } from "@krillion/api/tables.schema";
import { scaleLinear } from "d3-scale";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRows } from "../lib/data.ts";
import { compact, full, signed, TIER_NAMES } from "../lib/format.ts";
import { useWidth } from "../lib/hooks.ts";
import { Judged, type Verdict } from "../lib/tiers.ts";
import { type At, Tooltip } from "./Tooltip.tsx";

const HEIGHT = 560;
const TOP = 34;
const BOTTOM = 14;
const LEFT = 48;
/** How close the pointer has to be to a dot, in pixels. */
const REACH = 24;

const NONE: readonly Judged[] = [];

type Dot = { x: number; y: number; answer: Judged };

/** log10, with room below 1 for the answers nobody picked. */
const depth = (players: number) => (players === 0 ? -0.5 : Math.log10(players));

/** Steady scatter: an answer keeps its place between renders and between days. */
function jitter(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * One question's answers, sunk to the depth their picks put them at. Columns are Krillion's
 * tiers; the zones behind them are where each tier belongs if it follows picks. Every dot
 * outside its own column's zone is in the wrong tier.
 */
export function DepthChart({ source }: { source: string }) {
  const { data: answers = NONE } = useRows(Judged, `FROM ${source} ORDER BY rank`);
  const [box, width] = useWidth<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ dot: Dot; at: At } | null>(null);

  const plot = useMemo(() => {
    const tiers = TIERS.filter((t) => answers.some((a) => a.tier === t));
    // Answers arrive most-picked first, so the ends of the list are the ends of the scale.
    const y = scaleLinear()
      .domain([depth(answers[0]?.players ?? 1) + 0.15, depth(answers.at(-1)?.players ?? 0) - 0.2])
      .range([TOP, HEIGHT - BOTTOM]);
    const column = Math.max(0, width - LEFT) / (tiers.length || 1);

    // Each zone is a run of answers, and the line between two falls halfway.
    const zones = tiers.map((tier) => {
      const ds = answers.filter((a) => a.earned === tier).map((a) => depth(a.players));
      return { tier, top: y(ds[0] ?? 0), bottom: y(ds.at(-1) ?? 0) };
    });
    for (const [i, zone] of zones.entries()) {
      const next = zones[i + 1];
      if (next) zone.bottom = next.top = (zone.bottom + next.top) / 2;
      else zone.bottom = HEIGHT - BOTTOM;
      if (i === 0) zone.top = TOP;
    }

    const dots = answers.map((answer): Dot => {
      const spread = 0.08 + 0.84 * jitter(answer.answer);
      // Unpicked answers would be one flat line, so they get a little height, kept to the
      // side of the zone edge they belong on.
      const lift = answer.players > 0 ? 0 : 3 + 11 * jitter(`${answer.answer}~`);
      return {
        x: LEFT + (tiers.indexOf(answer.tier) + spread) * column,
        y: y(depth(answer.players)) + (answer.earned === "krillion" ? lift / 2 : -lift),
        answer,
      };
    });
    return { tiers, zones, dots, column, y };
  }, [answers, width]);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!canvas.current || !ctx || !width) return;
    const ratio = devicePixelRatio;
    canvas.current.width = width * ratio;
    canvas.current.height = HEIGHT * ratio;
    ctx.scale(ratio, ratio);
    const style = getComputedStyle(canvas.current);
    const color = (v: Verdict) => style.getPropertyValue(`--color-verdict-${v}`);
    // Misplaced dots go on top: they're the point, and they're outnumbered.
    for (const verdict of ["right", "under", "over"] as const) {
      ctx.fillStyle = color(verdict);
      for (const tier of plot.tiers) {
        const mine = plot.dots.filter(
          (d) => d.answer.verdict === verdict && d.answer.tier === tier,
        );
        // Fainter and smaller the more there are, so 60,000 dots read as density, not a slab.
        ctx.globalAlpha = Math.max(0.25, Math.min(1, 25 / Math.sqrt(mine.length + 1)));
        const radius = tier === "krillion" ? 6 : mine.length > 3000 ? 1.8 : 3;
        for (const d of mine) {
          ctx.beginPath();
          ctx.arc(d.x, d.y, radius, 0, 7);
          ctx.fill();
        }
      }
    }
  }, [plot, width]);

  const ticks = [0, 1, 10, 100, 1000, 10_000, 100_000].filter((t) => {
    const y = plot.y(depth(t));
    return y >= TOP && y <= HEIGHT - BOTTOM;
  });

  return (
    <div
      ref={box}
      className="relative"
      style={{ height: HEIGHT }}
      onPointerLeave={() => setHover(null)}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        const dot = nearest(plot.dots, at);
        setHover(dot && { dot, at: { x: dot.x, y: dot.y } });
      }}
    >
      <svg width={width} height={HEIGHT} className="absolute inset-0" aria-hidden>
        {plot.zones.map((z, i) => (
          <g key={z.tier}>
            {/* The one lit cell in each column is where that tier belongs. */}
            <rect
              x={LEFT + i * plot.column + 1}
              y={z.top + 1}
              width={Math.max(0, plot.column - 2)}
              height={Math.max(2, z.bottom - z.top - 2)}
              rx={4}
              className="fill-zone"
            />
            {i > 0 && <line x1={LEFT} x2={width} y1={z.top} y2={z.top} className="stroke-line" />}
            <text
              x={LEFT + (i + 0.5) * plot.column}
              y={16}
              textAnchor="middle"
              className="fill-ink text-sm font-semibold"
            >
              {TIER_NAMES[z.tier]}
            </text>
          </g>
        ))}
        {ticks.map((t) => (
          <text
            key={t}
            x={LEFT - 8}
            y={plot.y(depth(t))}
            dy="0.35em"
            textAnchor="end"
            className="fill-muted text-xs tabular-nums"
          >
            {t < 1000 ? t : compact(t)}
          </text>
        ))}
      </svg>
      <canvas
        ref={canvas}
        className="absolute inset-0"
        style={{ width, height: HEIGHT }}
        role="img"
        aria-label="Each answer's picks by tier. The same numbers are in the table below."
      />
      {hover && (
        <>
          <span
            className="pointer-events-none absolute size-4 -translate-1/2 rounded-full border-2 border-ink"
            style={{ left: hover.dot.x, top: hover.dot.y }}
          />
          <Tooltip at={hover.at} width={width}>
            <p className="font-semibold">{hover.dot.answer.answer}</p>
            <p className="text-muted">
              {full(hover.dot.answer.players)} picks, no. {full(hover.dot.answer.rank)}
            </p>
            <p className="text-muted">
              {hover.dot.answer.verdict === "right"
                ? `${TIER_NAMES[hover.dot.answer.tier]}, rightly`
                : `${TIER_NAMES[hover.dot.answer.tier]}, but picked like ${TIER_NAMES[hover.dot.answer.earned]} (${signed(hover.dot.answer.bonus)})`}
            </p>
          </Tooltip>
        </>
      )}
    </div>
  );
}

function nearest(dots: readonly Dot[], { x, y }: At): Dot | null {
  let best: Dot | null = null;
  let distance = REACH ** 2;
  for (const dot of dots) {
    const d = (dot.x - x) ** 2 + (dot.y - y) ** 2;
    // `<=` so that where dots overlap, the one drawn last (the misplaced one) wins ties.
    if (d <= distance) [best, distance] = [dot, d];
  }
  return best;
}
