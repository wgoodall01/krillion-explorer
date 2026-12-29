import { scaleLinear } from "d3-scale";
import { type ReactNode, useState } from "react";
import { minutes, type Span } from "../lib/analysis.ts";
import { timeLabel } from "../lib/format.ts";
import { useWidth } from "../lib/hooks.ts";
import { Tooltip } from "./Tooltip.tsx";

/**
 * A value for each span of the day, as a line that steps: a span is as wide as the time it covers,
 * since that's all we know about when its picks came in.
 */
export function StepChart({
  spans,
  values,
  color,
  label,
  height,
  axis = false,
  zero = false,
  tooltip,
}: {
  spans: readonly Span[];
  values: readonly number[];
  color: string;
  /** What it shows, for a screen reader. */
  label: string;
  height: number;
  /** Draw the axes. Otherwise it's only the line. */
  axis?: boolean;
  /** Start from 0. */
  zero?: boolean;
  tooltip: (span: number) => ReactNode;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);

  const left = axis ? 44 : 0;
  const bottom = height - (axis ? 26 : 2);
  const end = minutes(spans.at(-1)?.to ?? "24_00");
  const x = scaleLinear()
    .domain([0, end])
    .range([left, width - 1]);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const y = scaleLinear()
    .domain([zero ? 0 : low, high === low ? low + 1 : high])
    .nice(4)
    .range([bottom, 8]);
  const steps = spans.map(({ from, to }, i) => ({
    x0: x(minutes(from)),
    x1: x(minutes(to)),
    y: y(values[i] ?? 0),
  }));
  const line = steps.map((s, i) => `${i ? "L" : "M"}${s.x0},${s.y}H${s.x1}`).join("");
  const at = hover === null ? undefined : steps[hover];

  // Whole hours, as many as fit.
  const every = [60, 120, 180, 360, 720].find((m) => (width - left) / (end / m) > 64) ?? 720;
  const times = Array.from({ length: Math.floor(end / every) + 1 }, (_, i) => i * every);

  return (
    <div
      ref={box}
      className="relative"
      style={{ height }}
      onPointerLeave={() => setHover(null)}
      onPointerMove={(e) => {
        const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const span = steps.findIndex((s) => px <= s.x1);
        setHover(px < left ? null : span === -1 ? steps.length - 1 : span);
      }}
    >
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" role="img">
          <title>{label}</title>
          {axis &&
            y.ticks(4).map((tick) => (
              <g key={tick}>
                <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} className="stroke-line" />
                <text
                  x={left - 8}
                  y={y(tick)}
                  dy="0.35em"
                  textAnchor="end"
                  className="fill-muted text-xs tabular-nums"
                >
                  {tick}
                </text>
              </g>
            ))}
          {axis &&
            times.map((time) => (
              <text
                key={time}
                x={x(time)}
                y={height - 6}
                textAnchor={time === 0 ? "start" : end - time < every / 4 ? "end" : "middle"}
                className="fill-muted text-xs"
              >
                {hourLabel(time)}
              </text>
            ))}
          {!axis && <line x2={width} y1={bottom} y2={bottom} className="stroke-line" />}
          {at && (
            <rect
              x={at.x0}
              y={8}
              width={at.x1 - at.x0}
              height={bottom - 8}
              className="fill-ink"
              fillOpacity={0.08}
            />
          )}
          <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        </svg>
      )}
      {at && hover !== null && (
        <Tooltip at={{ x: (at.x0 + at.x1) / 2, y: at.y }} width={width}>
          {tooltip(hover)}
          <p className="text-muted">{spanLabel(spans[hover])}</p>
        </Tooltip>
      )}
    </div>
  );
}

export const spanLabel = (span: Span | undefined) =>
  span
    ? `${span.from === "00_00" ? "midnight" : timeLabel(span.from)} to ${timeLabel(span.to)}`
    : "";

/** 780 as "1 PM". */
const hourLabel = (time: number) =>
  `${Math.floor(time / 60) % 12 || 12} ${time % 1440 < 720 ? "AM" : "PM"}`;
