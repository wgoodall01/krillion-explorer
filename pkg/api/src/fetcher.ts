import { DurableObject } from "cloudflare:workers";
import { and, eq } from "drizzle-orm";
import { getDb } from "./db/client.ts";
import { fetches, files } from "./db/schema.ts";
import {
  findSheetAction,
  getPopularity,
  getSheet,
  getToday,
  KrillionError,
  type SheetAnswer,
  type Today,
} from "./krillion.ts";
import { answersToParquet, PARQUET_TYPE, questionsToParquet } from "./parquet.ts";
import type { AnswerRow, QuestionRow, TableName } from "./tables.schema.ts";
import { firstFreeSlot, partitionFor } from "./time.ts";

const RETRY_DELAY_MS = 5 * 60_000;
const ACTION_KEY = "sheet-action-id";

type Trigger = "cron" | "retry" | "manual";
export type FetchResult =
  | { status: "ok"; id: number; dt: string; fetch: string; files: string[] }
  | { status: "error"; id: number; dt: string; fetch: string; error: string };

/**
 * The one thing that talks to krillion.io. There is a single instance, so fetches can't
 * overlap, and its alarm is the retry timer.
 */
export class Fetcher extends DurableObject<Env> {
  private _inFlight: Promise<FetchResult> | null = null;

  /** The hourly fetch. Schedules one retry if it fails. */
  async runScheduled(): Promise<FetchResult> {
    // Armed BEFORE the work, not on failure, so the retry also covers the ways an attempt can
    // end without reaching a catch block: out of memory, or a deploy landing mid-fetch.
    await this.ctx.storage.setAlarm(Date.now() + RETRY_DELAY_MS);
    const result = await this._run("cron");
    if (result.status === "ok") {
      await this.ctx.storage.deleteAlarm();
    } else {
      await this.ctx.storage.setAlarm(Date.now() + RETRY_DELAY_MS);
      console.warn({ message: "Krillion fetch failed; retrying in 5 minutes", ...result });
    }
    return result;
  }

  /** A fetch someone asked for. They see the outcome, so it neither retries nor touches a
   * retry that's already pending. */
  async runManual(): Promise<FetchResult> {
    return this._run("manual");
  }

  override async alarm(info?: AlarmInvocationInfo): Promise<void> {
    // The platform re-runs an alarm that died. One retry is the policy, so stop there.
    const result = info?.isRetry
      ? { status: "error" as const, error: "The retry was interrupted" }
      : await this._run("retry");
    if (result.status === "error") {
      console.error({
        message: "Krillion fetch failed twice; giving up until next hour",
        ...result,
      });
    }
  }

  private _run(trigger: Trigger): Promise<FetchResult> {
    this._inFlight ??= this._attempt(trigger).finally(() => {
      this._inFlight = null;
    });
    return this._inFlight;
  }

  /** One attempt, recorded in D1 whatever happens. */
  private async _attempt(trigger: Trigger): Promise<FetchResult> {
    const db = await getDb(this.env.DB);
    const startedAt = new Date();
    const now = partitionFor(startedAt);

    // Nothing else can be running, so a row that says otherwise belongs to an attempt that died.
    await db
      .update(fetches)
      .set({ status: "error", error: "Interrupted", finishedAt: startedAt.toISOString() })
      .where(eq(fetches.status, "running"));

    const sameDay = await db
      .select({ fetch: fetches.fetch })
      .from(fetches)
      .where(eq(fetches.dt, now.dt));
    const slot = {
      dt: now.dt,
      fetch: firstFreeSlot(now.fetch, new Set(sameDay.map((r) => r.fetch))),
    };
    const [row] = await db
      .insert(fetches)
      .values({ ...slot, status: "running", trigger, startedAt: startedAt.toISOString() })
      .returning({ id: fetches.id });
    if (!row) throw new Error("D1 returned no row for the new fetch");
    const at = { id: row.id, ...slot };

    try {
      const { questions, answers } = await this._extract(slot.dt);
      const written = [
        await this._store("question", slot, questionsToParquet(questions), questions.length),
        await this._store("answer", slot, answersToParquet(answers), answers.length),
      ];
      // Together, so a file is never listed for a fetch that isn't "ok", or the reverse.
      await db.batch([
        db.insert(files).values(written.map((f) => ({ ...f, fetchId: at.id }))),
        db
          .update(fetches)
          .set({ status: "ok", finishedAt: new Date().toISOString() })
          .where(and(eq(fetches.id, at.id), eq(fetches.status, "running"))),
      ]);
      const names = written.map((f) => f.filename);
      console.log({ message: "Krillion fetch ok", trigger, ...at, answers: answers.length });
      return { status: "ok", ...at, files: names };
    } catch (cause) {
      const error = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
      await db
        .update(fetches)
        .set({ status: "error", error, finishedAt: new Date().toISOString() })
        .where(eq(fetches.id, at.id));
      return { status: "error", ...at, error };
    }
  }

  private async _extract(dt: string): Promise<{ questions: QuestionRow[]; answers: AnswerRow[] }> {
    const today = await getToday();
    if (today.date !== dt) {
      throw new KrillionError(`Krillion is serving ${today.date}, but it's ${dt} in New York`);
    }

    // One at a time: the payloads run to 10 MB, and a Durable Object has 128 MB.
    const sheets: SheetAnswer[][] = [];
    for (const prompt of today.prompts) {
      // eslint-disable-next-line no-await-in-loop
      sheets.push(await this._sheet(today, prompt.id));
    }

    // Counts come last, so they're as fresh as the rest of the snapshot claims to be. This
    // also fails if the day turned over while we were reading: past days are refused.
    const popularity = await getPopularity(dt);
    if (popularity.date !== dt) throw new KrillionError(`Counts are for ${popularity.date}`);

    const questions: QuestionRow[] = [];
    const answers: AnswerRow[] = [];
    for (const [i, prompt] of today.prompts.entries()) {
      const id = Number(prompt.id.slice(1));
      const counts = popularity.prompts[prompt.id];
      if (!counts) throw new KrillionError(`No player counts for ${prompt.id}`);
      const rows = (sheets[i] ?? []).map((a) => ({
        id,
        ...a,
        players: Object.hasOwn(counts, a.answer) ? (counts[a.answer] ?? 0) : 0,
      }));
      for (const row of rows) answers.push(row);
      questions.push({
        id,
        text: prompt.text,
        day_number: today.dayNumber,
        revision: today.revision,
        answers: rows.length,
        players: rows.reduce((sum, r) => sum + r.players, 0),
        counts_as_of: new Date(popularity.asOf),
      });
    }
    return { questions, answers };
  }

  /** A question's answers, re-learning the server action's id if Krillion has deployed. */
  private async _sheet(today: Today, promptId: string): Promise<SheetAnswer[]> {
    const known = await this.ctx.storage.get<string>(ACTION_KEY);
    const cached = known ? await getSheet(known, today, promptId) : null;
    if (cached) return cached;

    const found = await findSheetAction();
    const sheet = await getSheet(found, today, promptId);
    if (!sheet) throw new KrillionError(`No answer sheet for ${promptId}`);
    await this.ctx.storage.put(ACTION_KEY, found);
    return sheet;
  }

  private async _store(
    tableName: TableName,
    { dt, fetch }: { dt: string; fetch: string },
    body: ArrayBuffer,
    rows: number,
  ) {
    const filename = `extract/${tableName}/dt=${dt}/fetch=${fetch}/${tableName}.parquet`;
    await this.env.BUCKET.put(filename, body, { httpMetadata: { contentType: PARQUET_TYPE } });
    return { tableName, filename, bytes: body.byteLength, rows };
  }
}
