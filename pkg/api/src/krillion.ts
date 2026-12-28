import { z } from "zod";
import { Tier } from "./tables.schema.ts";

/**
 * A client for the undocumented endpoints krillion.io's own front end uses. Read-only, and
 * sends no player id.
 *
 * The tier list isn't a JSON endpoint: it's a Next.js server action (`renderDailyAnswerRound`,
 * what the results page calls when you expand a question), addressed by an id that changes
 * when they deploy. So the id is looked up from their JavaScript, cached by the caller, and
 * looked up again when it stops working.
 */
const BASE = "https://krillion.io";
const TIMEOUT_MS = 30_000;

const Today = z.object({
  date: z.iso.date(),
  revision: z.string().min(1),
  dayNumber: z.number().int(),
  prompts: z.array(z.object({ id: z.string().regex(/^p\d+$/), text: z.string() })).min(1),
});
export type Today = z.infer<typeof Today>;

const Popularity = z.object({
  date: z.iso.date(),
  asOf: z.iso.datetime(),
  prompts: z.record(z.string(), z.record(z.string(), z.number().int().nonnegative())),
});
export type Popularity = z.infer<typeof Popularity>;

/** Zod strips what isn't named here. That matters: each answer carries a list of accepted
 * misspellings, which is four fifths of the payload and nothing we store. */
const SheetAnswer = z.object({
  answer: z.string(),
  tier: Tier,
  score: z.number().int(),
  quip: z.string().nullish(),
});
export type SheetAnswer = { answer: string; tier: Tier; score: number; quip: string | null };

const Sheet = z.object({ answers: z.array(SheetAnswer).min(1) });

export class KrillionError extends Error {
  override name = "KrillionError";
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new KrillionError(`${init?.method ?? "GET"} ${path} returned ${res.status}`);
  }
  return res;
}

export async function getToday(): Promise<Today> {
  return Today.parse(await (await request("/api/today")).json());
}

export async function getPopularity(date: string): Promise<Popularity> {
  return Popularity.parse(
    await (await request(`/api/answer-popularity?date=${encodeURIComponent(date)}`)).json(),
  );
}

/** Find the server action's current id by reading the site's JavaScript. */
export async function findSheetAction(): Promise<string> {
  const html = await (await request("/")).text();
  const chunks = new Set(html.match(/\/_next\/static\/chunks\/[^"\\ ]+?\.js[^"\\ ]*/g));
  for (const src of chunks) {
    // In sequence on purpose: it's a rare lookup, and it stops at the first hit.
    // eslint-disable-next-line no-await-in-loop
    const id = parseSheetAction(await (await request(src)).text());
    if (id) return id;
  }
  throw new KrillionError(`renderDailyAnswerRound not found in ${chunks.size} chunks`);
}

export function parseSheetAction(js: string): string | null {
  return (
    /createServerReference\)\("([0-9a-f]+)"[^()]*?"renderDailyAnswerRound"\)/.exec(js)?.[1] ?? null
  );
}

/** One question's full answer list, or `null` if the action id no longer works. */
export async function getSheet(
  action: string,
  today: Today,
  promptId: string,
): Promise<SheetAnswer[] | null> {
  const res = await fetch(`${BASE}/`, {
    method: "POST",
    headers: {
      Accept: "text/x-component",
      "Content-Type": "text/plain;charset=UTF-8",
      Origin: BASE,
      "next-action": action,
    },
    body: JSON.stringify([today.date, promptId, null, "web", today.revision]),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404 || res.status === 400) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) throw new KrillionError(`Answer sheet ${promptId} returned ${res.status}`);
  return parseSheet(await res.text());
}

/**
 * Pull the answers out of a React Server Components payload: newline-separated `id:json`
 * rows, where row 1 is `["$", component, key, props]`.
 */
export function parseSheet(rsc: string): SheetAnswer[] | null {
  const row = /^1:(\[.*)$/m.exec(rsc)?.[1];
  if (!row) return null;
  const element: unknown = JSON.parse(row);
  if (!Array.isArray(element)) return null;
  return Sheet.parse(element[3]).answers.map((a) => ({
    answer: unescape(a.answer) ?? "",
    tier: a.tier,
    score: a.score,
    quip: unescape(a.quip),
  }));
}

/** RSC marks special values with a leading `$`, and doubles a literal one ("$$werve"). */
function unescape(value: string | null | undefined): string | null {
  if (value == null || value === "$undefined") return null;
  return value.startsWith("$$") ? value.slice(1) : value;
}
