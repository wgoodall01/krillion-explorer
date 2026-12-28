/** Krillion's day turns over at midnight Eastern, so every date and time we store is ET. */
const ET = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** The Hive partition values for an instant: `dt=YYYY-MM-DD`, `fetch=HH_MM`. */
export function partitionFor(at: Date): { dt: string; fetch: string } {
  const p = Object.fromEntries(ET.formatToParts(at).map(({ type, value }) => [type, value]));
  return { dt: `${p.year}-${p.month}-${p.day}`, fetch: `${p.hour}_${p.minute}` };
}

/**
 * The first `HH_MM` at or after `wanted` that isn't in `taken`.
 *
 * Objects in R2 are served as immutable, so a partition must never be written twice. Two
 * things would otherwise do it: two manual fetches in the same minute, and the hour that
 * repeats when daylight saving ends.
 */
export function firstFreeSlot(wanted: string, taken: ReadonlySet<string>): string {
  const [h = 0, m = 0] = wanted.split("_").map(Number);
  for (let minute = h * 60 + m; minute < 24 * 60; minute++) {
    const slot = `${pad(Math.floor(minute / 60))}_${pad(minute % 60)}`;
    if (!taken.has(slot)) return slot;
  }
  throw new Error(`No free fetch slot at or after ${wanted}`);
}

const pad = (n: number) => String(n).padStart(2, "0");
