import type { Tier } from "../api/tables.schema.ts";
import { TierLabel } from "./TierLabel.tsx";

/** Where `CheatingNote` is. */
export const CHEATING = "#cheating";

/** An asterisk that jumps to `CheatingNote`. */
export function CheatingMark() {
  return (
    <a href={CHEATING} aria-label="Why Krillions get picked so often" className="px-1 text-ink">
      *
    </a>
  );
}

/** Goes at the foot of the page. */
export function CheatingNote() {
  return (
    <p id={CHEATING.slice(1)} className="max-w-2xl target:text-ink">
      * We think the Krillions get picked this often because it's so easy to cheat. Anyone can look
      up the day's answers, and everyone who does picks the same one.
    </p>
  );
}

/**
 * The tier an answer's picks earned it. If Krillion made it the Krillion, that comes with an
 * asterisk. Leave `link` off inside a tooltip or a button, where a link can't be clicked.
 */
export function EarnedLabel({ tier, earned, link }: { tier: Tier; earned: Tier; link?: boolean }) {
  const marked = tier === "krillion" && earned !== "krillion";
  return (
    <span className="whitespace-nowrap">
      <TierLabel tier={earned} />
      {marked && (link ? <CheatingMark /> : "*")}
    </span>
  );
}
