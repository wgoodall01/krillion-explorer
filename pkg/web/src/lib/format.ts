import type { Tier } from "@krillion/api/tables.schema";
import type { Verdict } from "./tiers.ts";

export const TIER_NAMES: Record<Tier, string> = {
  plankton: "Plankton",
  tooclever: "Too Clever",
  schooler: "Schooler",
  rare: "Rare",
  deepcut: "Deep Cut",
  krillion: "Krillion",
};

export const VERDICT_NAMES: Record<Verdict, string> = {
  over: "Overpaid",
  right: "Right tier",
  under: "Underpaid",
};

/** CSS custom properties, defined in styles.css. */
export const VERDICT_COLORS: Record<Verdict, string> = {
  over: "var(--color-verdict-over)",
  right: "var(--color-verdict-right)",
  under: "var(--color-verdict-under)",
};

const compactFormat = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});
const fullFormat = new Intl.NumberFormat("en-US");

export const compact = (n: number) => compactFormat.format(n);
export const full = (n: number) => fullFormat.format(n);

export function percent(share: number): string {
  const p = share * 100;
  if (p > 0 && p < 0.1) return "<0.1%";
  return `${p < 10 && p > 0 ? p.toFixed(1) : Math.round(p)}%`;
}

export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** `2026-12-28` as "Mon, Dec 28". Noon, so no time zone can move it to another day. */
export const dayLabel = (dt: string) =>
  new Date(`${dt}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

/** `16_05` as "4:05 PM". */
export function timeLabel(fetch: string): string {
  const [h = 0, m = 0] = fetch.split("_").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function ordinal(n: number): string {
  const suffix = { one: "st", two: "nd", few: "rd", other: "th", zero: "th", many: "th" };
  return full(n) + suffix[new Intl.PluralRules("en-US", { type: "ordinal" }).select(n)];
}
