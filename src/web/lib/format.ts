import type { Tier } from "../../api/tables.schema.ts";
import deepcut from "../icons/deepcut.png";
import krillion from "../icons/krillion.png";
import plankton from "../icons/plankton.png";
import rare from "../icons/rare.png";
import schooler from "../icons/schooler.png";
import tooclever from "../icons/tooclever.png";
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
  over: "Overrated",
  right: "Right tier",
  under: "Underrated",
};

/** Krillion's colours. CSS custom properties, defined in styles.css. */
export const TIER_COLORS: Record<Tier, string> = {
  plankton: "var(--color-tier-plankton)",
  tooclever: "var(--color-tier-tooclever)",
  schooler: "var(--color-tier-schooler)",
  rare: "var(--color-tier-rare)",
  deepcut: "var(--color-tier-deepcut)",
  krillion: "var(--color-tier-krillion)",
};

/** Krillion's own icons. */
export const TIER_ICONS: Record<Tier, string> = {
  plankton,
  tooclever,
  schooler,
  rare,
  deepcut,
  krillion,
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

/** Two significant figures, for shares too small for `percent`. */
export function finePercent(share: number): string {
  const p = share * 100;
  if (p === 0) return "0%";
  if (p < 0.0001) return "<0.0001%";
  return `${p >= 10 ? Math.round(p) : p.toPrecision(2)}%`;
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
