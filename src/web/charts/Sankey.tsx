import { Tier, TIERS } from "../../api/tables.schema.ts";
import { useId, useState } from "react";
import { z } from "zod";
import { useRows } from "../lib/data.ts";
import {
  compact,
  full,
  percent,
  TIER_COLORS,
  TIER_ICONS,
  TIER_NAMES,
  VERDICT_NAMES,
} from "../lib/format.ts";
import { useWidth } from "../lib/hooks.ts";
import { POINTS, Verdict } from "../lib/tiers.ts";
import { CHEATING, EarnedLabel } from "../Cheating.tsx";
import { TierLabel } from "../TierLabel.tsx";
import { type At, Tooltip } from "./Tooltip.tsx";

const HEIGHT = 520;
const TOP = 34;
const NODE = 10;
/** Room for a label beside even the thinnest node. */
const GAP = 36;

/** Every answer Krillion put in `from` that its picks put in `to`. */
const Flow = z.object({
  from: Tier,
  to: Tier,
  verdict: Verdict,
  value: z.number(),
  answers: z.number(),
  picks: z.number(),
  /** The most-picked few. */
  examples: z.string(),
});
type Flow = z.infer<typeof Flow>;

type Node = { tier: Tier; y: number; height: number; total: number; wrong: number };
type Ribbon = Flow & { y0: number; y1: number; height: number };

/** Claim the next `height` of a node, and return where it starts. */
function take(ys: Map<Tier, number>, tier: Tier, height: number): number {
  const y = ys.get(tier) ?? 0;
  ys.set(tier, y + height);
  return y;
}

/** Two columns of the same tiers, stacked in the same order: a level ribbon is an answer
 * Krillion got right, and a sloping one is an answer it didn't. */
function layout(flows: readonly Flow[]) {
  const tiers = TIERS.filter((t) => flows.some((f) => f.from === t || f.to === t));
  const total = flows.reduce((sum, f) => sum + f.value, 0) || 1;
  const scale = (HEIGHT - TOP - GAP * tiers.length) / total;

  const stack = (side: "from" | "to") => {
    let y = TOP;
    return tiers.map((tier): Node => {
      const mine = flows.filter((f) => f[side] === tier);
      const sum = mine.reduce((s, f) => s + f.value, 0);
      const wrong = mine.reduce((s, f) => s + (f.from === f.to ? 0 : f.value), 0);
      const node = { tier, y, height: sum * scale, total: sum, wrong: sum ? wrong / sum : 0 };
      y += node.height + GAP;
      return node;
    });
  };
  const left = stack("from");
  const right = stack("to");

  const leftY = new Map(left.map((n) => [n.tier, n.y]));
  const rightY = new Map(right.map((n) => [n.tier, n.y]));
  // Dealt out in tier order on both sides, which keeps crossings to the unavoidable ones.
  const ribbons = tiers
    .flatMap((from) => tiers.map((to) => flows.find((f) => f.from === from && f.to === to)))
    .filter((f) => f !== undefined)
    .map((f): Ribbon => {
      const height = f.value * scale;
      return { ...f, height, y0: take(leftY, f.from, height), y1: take(rightY, f.to, height) };
    });
  return { left, right, ribbons };
}

export function Sankey({
  source,
  byPicks,
  selected,
  onSelect,
}: {
  source: string;
  /** Size ribbons by picks. Otherwise every tier gets the same height, shared by its answers. */
  byPicks: boolean;
  selected: string | null;
  onSelect: (flow: string | null) => void;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const id = useId();
  const [hover, setHover] = useState<{ flow: Ribbon; at: At } | null>(null);
  const flows = useRows(
    Flow,
    `WITH sized AS (
       SELECT *, ${byPicks ? "players" : "1 / count(*) OVER (PARTITION BY tier)"} AS size
       FROM ${source}
     )
     SELECT tier AS "from", earned AS "to", verdict, sum(size)::DOUBLE AS value,
       count(*) AS answers, sum(players) AS picks,
       array_to_string(arg_max(answer, players, 3), ', ') AS examples
     FROM sized GROUP BY tier, earned, verdict`,
  );
  const { left, right, ribbons } = layout(flows.data ?? []);
  const margin = width < 560 ? 104 : 140;
  const x0 = margin + NODE + 2;
  const x1 = width - margin - NODE - 2;
  const mid = (x0 + x1) / 2;
  const keyOf = (f: Flow) => `${f.from}.${f.to}`;
  const active = hover ? keyOf(hover.flow) : selected;

  return (
    <div
      ref={box}
      className="relative"
      style={{ minHeight: HEIGHT }}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 && flows.data && (
        <svg width={width} height={HEIGHT} className="block overflow-visible">
          <title>Where each tier's answers land when tiers follow picks</title>
          <text x={margin} y={14} textAnchor="end" className="fill-muted text-sm">
            Krillion says
          </text>
          <text x={width - margin} y={14} className="fill-muted text-sm">
            Players say
          </text>
          <defs>
            {ribbons.map((f) => (
              <linearGradient
                key={keyOf(f)}
                id={`${id}-${keyOf(f)}`}
                gradientUnits="userSpaceOnUse"
                x1={x0}
                x2={x1}
              >
                <stop offset="0.15" stopColor={TIER_COLORS[f.from]} />
                <stop offset="0.85" stopColor={TIER_COLORS[f.to]} />
              </linearGradient>
            ))}
          </defs>
          {ribbons.map((f) => {
            const key = keyOf(f);
            const h = Math.max(f.height, 1);
            const label = `${TIER_NAMES[f.from]} to ${TIER_NAMES[f.to]}: ${full(f.answers)} answers, ${full(f.picks)} picks`;
            const toggle = () => onSelect(selected === key ? null : key);
            return (
              <path
                key={key}
                d={`M${x0},${f.y0} C${mid},${f.y0} ${mid},${f.y1} ${x1},${f.y1} v${h} C${mid},${f.y1 + h} ${mid},${f.y0 + h} ${x0},${f.y0 + h} Z`}
                fill={`url(#${id}-${key})`}
                // Ribbons cross, so they have to be see-through; the hairline keeps the thin
                // ones findable and widens their hit area.
                stroke={TIER_COLORS[f.from]}
                strokeWidth={h < 4 ? 3 : 0}
                strokeOpacity={0.01}
                className="cursor-pointer outline-none transition-[fill-opacity] duration-150 focus-visible:stroke-ink focus-visible:[stroke-opacity:1]"
                fillOpacity={
                  active === key ? 0.95 : active !== null ? 0.12 : f.from === f.to ? 0.35 : 0.75
                }
                role="button"
                tabIndex={0}
                aria-pressed={selected === key}
                aria-label={label}
                onPointerMove={(e) => {
                  const rect = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                  if (!rect) return;
                  setHover({ flow: f, at: { x: e.clientX - rect.left, y: e.clientY - rect.top } });
                }}
                onFocus={() => setHover({ flow: f, at: { x: mid, y: (f.y0 + f.y1 + h) / 2 } })}
                onBlur={() => setHover(null)}
                onClick={toggle}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  toggle();
                }}
              />
            );
          })}
          {left.map((n) => (
            <g key={n.tier}>
              <NodeBar x={margin} node={n} />
              <image
                href={TIER_ICONS[n.tier]}
                x={margin - 32}
                y={n.y + n.height / 2 - 14}
                width={24}
                height={24}
              />
              <text x={margin - 36} y={n.y + n.height / 2} textAnchor="end">
                <tspan className="font-semibold" fill={TIER_COLORS[n.tier]}>
                  {TIER_NAMES[n.tier]}
                </tspan>
                {n.tier === "krillion" && n.wrong > 0 ? (
                  // All of it, because an asterisk is too small to hit in an SVG.
                  <a href={CHEATING}>
                    <tspan x={margin - 36} dy="1.25em" className="fill-muted text-sm">
                      {percent(n.wrong)} wrong*
                    </tspan>
                  </a>
                ) : (
                  <tspan x={margin - 36} dy="1.25em" className="fill-muted text-sm">
                    {n.total ? `${percent(n.wrong)} wrong` : "none"}
                  </tspan>
                )}
              </text>
            </g>
          ))}
          {right.map((n) => (
            <g key={n.tier}>
              <NodeBar x={width - margin - NODE} node={n} />
              <image
                href={TIER_ICONS[n.tier]}
                x={width - margin + 8}
                y={n.y + n.height / 2 - 14}
                width={24}
                height={24}
              />
              <text x={width - margin + 36} y={n.y + n.height / 2}>
                <tspan className="font-semibold" fill={TIER_COLORS[n.tier]}>
                  {TIER_NAMES[n.tier]}
                </tspan>
                <tspan x={width - margin + 36} dy="1.25em" className="fill-muted text-sm">
                  {/* With tiers forced to one height, the right-hand sizes don't measure anything. */}
                  {byPicks && `${compact(n.total)} picks`}
                </tspan>
              </text>
            </g>
          ))}
        </svg>
      )}
      {hover && (
        <Tooltip at={hover.at} width={width}>
          <p className="font-semibold">
            <TierLabel tier={hover.flow.from} />
            {hover.flow.from === hover.flow.to ? (
              ", rightly"
            ) : (
              <>
                , but picked like <EarnedLabel tier={hover.flow.from} earned={hover.flow.to} />
              </>
            )}
          </p>
          <p className="text-muted">
            {full(hover.flow.answers)} {hover.flow.answers === 1 ? "answer" : "answers"},{" "}
            {compact(hover.flow.picks)} picks
          </p>
          {hover.flow.verdict !== "right" && (
            <p className="text-muted">
              {VERDICT_NAMES[hover.flow.verdict]} by{" "}
              {Math.abs(POINTS[hover.flow.from] - POINTS[hover.flow.to])} points
            </p>
          )}
          <p className="mt-1">{hover.flow.examples}</p>
        </Tooltip>
      )}
    </div>
  );
}

function NodeBar({ x, node }: { x: number; node: Node }) {
  return (
    <rect
      x={x}
      y={node.y}
      width={NODE}
      height={Math.max(node.height, 1)}
      rx={Math.min(2, node.height / 2)}
      fill={TIER_COLORS[node.tier]}
    />
  );
}
