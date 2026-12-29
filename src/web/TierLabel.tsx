import type { Tier } from "../api/tables.schema.ts";
import { TIER_COLORS, TIER_ICONS, TIER_NAMES } from "./lib/format.ts";

/** A tier's name, in its colour and with its icon, the way Krillion shows it. */
export function TierLabel({ tier }: { tier: Tier }) {
  return (
    <span className="whitespace-nowrap" style={{ color: TIER_COLORS[tier] }}>
      <img src={TIER_ICONS[tier]} alt="" className="mr-1 inline-block size-5 align-[-0.25em]" />
      {TIER_NAMES[tier]}
    </span>
  );
}
