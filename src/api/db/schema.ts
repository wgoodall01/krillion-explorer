import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { FetchStatus, TableName } from "../tables.schema.ts";

/** One row per attempt to fetch Krillion, successful or not. */
export const fetches = sqliteTable(
  "fetches",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    /** The Hive partition this attempt writes to, in Eastern time. */
    dt: text().notNull(),
    fetch: text().notNull(),
    status: text().$type<FetchStatus>().notNull(),
    trigger: text().$type<"cron" | "retry" | "manual">().notNull(),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    error: text(),
  },
  (t) => [uniqueIndex("fetches_partition").on(t.dt, t.fetch)],
);

/** Every object in R2. A file exists as far as readers are concerned once it's listed here. */
export const files = sqliteTable(
  "files",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    fetchId: integer("fetch_id")
      .notNull()
      .references(() => fetches.id),
    tableName: text("table_name").$type<TableName>().notNull(),
    /** The R2 key; also the path under `/api/data/`. */
    filename: text().notNull(),
    bytes: integer().notNull(),
    rows: integer().notNull(),
  },
  (t) => [uniqueIndex("files_filename").on(t.filename)],
);
