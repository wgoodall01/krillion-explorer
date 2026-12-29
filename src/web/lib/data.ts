import { partitionFor } from "../../api/time.ts";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { TIERS } from "../../api/tables.schema.ts";
import { columns, query, refresh } from "./duckdb.ts";

/** One fetch of one day. */
const Snapshot = z.object({
  dt: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  fetch: z.string().regex(/^\d\d_\d\d$/),
  answer: z.url(),
  question: z.url(),
});
export type Snapshot = z.infer<typeof Snapshot>;

/** Every snapshot there is, newest first. */
export function useSnapshots() {
  return useQuery({
    queryKey: ["snapshots"],
    queryFn: async () => {
      const { files } = await refresh();
      if (files === 0) return [];
      return query(
        Snapshot,
        `SELECT dt, "fetch",
           any_value(url) FILTER (table_name = 'answer') AS answer,
           any_value(url) FILTER (table_name = 'question') AS question
         FROM files GROUP BY dt, "fetch"
         HAVING answer IS NOT NULL AND question IS NOT NULL
         ORDER BY dt DESC, "fetch" DESC`,
      );
    },
    refetchInterval: 5 * 60_000,
    // A timeout has already kept them waiting long enough.
    retry: (failures, error) => error.name !== "TimeoutError" && failures < 3,
  });
}

/**
 * Load a snapshot's answers into a local table, judged, and return the table's name. The page
 * queries that, so changing a filter doesn't go back to the network.
 *
 * It reads the one file rather than filtering `answer_all`, which would have the browser check
 * on every file in the archive first.
 */
export function useJudged(snapshot: Snapshot) {
  return useQuery({
    queryKey: ["judged", snapshot],
    queryFn: async () => {
      const id = `${snapshot.dt}_${snapshot.fetch}`.replaceAll("-", "_");
      await query(
        z.unknown(),
        `CREATE TABLE IF NOT EXISTS raw_${id} AS FROM ${parquet(snapshot.answer)}`,
      );
      await query(
        z.unknown(),
        `CREATE TABLE IF NOT EXISTS judged_${id} AS
         SELECT * EXCLUDE (dt, "fetch") FROM judge('raw_${id}')`,
      );
      return `judged_${id}`;
    },
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });
}

const place = (tier: "tier" | "earned") =>
  `list_position(['${TIERS.join("', '")}'], ${tier}::VARCHAR) - 1 AS ${tier}`;

/**
 * Every answer in a judged table, a column at a time: there can be over 100,000. Tiers are
 * their place in TIERS.
 */
export function useAnswers(source: string) {
  return useQuery({
    queryKey: ["answers", source],
    queryFn: async () => {
      // The scatter comes from the answer's name, so it keeps its place from hour to hour.
      const table = await columns(
        `SELECT id, ${place("tier")}, ${place("earned")}, players, rank, bonus, answer,
           hash(answer) % 10000 / 10000 AS across, hash(answer || '~') % 10000 / 10000 AS lift
         FROM ${source}`,
      );
      return {
        length: table.length,
        id: table.numbers("id"),
        tier: table.numbers("tier"),
        earned: table.numbers("earned"),
        players: table.numbers("players"),
        rank: table.numbers("rank"),
        /** Points scored beyond what its picks earned: above 0 is overrated. */
        bonus: table.numbers("bonus"),
        across: table.numbers("across"),
        lift: table.numbers("lift"),
        text: (row: number) => table.text("answer", row),
      };
    },
    staleTime: Infinity,
    structuralSharing: false,
    placeholderData: keepPreviousData,
    retry: false,
    throwOnError: true,
  });
}
export type Answers = NonNullable<ReturnType<typeof useAnswers>["data"]>;

/** One file from the index, as something to select from. */
export const parquet = (url: string) => `read_parquet('${url}', hive_partitioning = true)`;

/** The date Krillion is on. */
export const today = () => partitionFor(new Date()).dt;

/** The rows of a query. A snapshot never changes, so neither does the answer. */
export function useRows<Row extends z.ZodType>(
  row: Row,
  sql: string,
  params: readonly (string | number)[] = [],
) {
  return useQuery({
    queryKey: ["sql", sql, params],
    queryFn: () => query(row, sql, params),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    // These only read local tables, so a failure is a bug and trying again won't fix it. Let
    // the error boundary show it rather than leave a hole in the page.
    retry: false,
    throwOnError: true,
  });
}
