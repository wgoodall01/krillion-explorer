import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.ts";

/** Migrations ship inside the Worker, so deploying it is all it takes to deploy them. */
const MIGRATIONS = Object.entries(
  import.meta.glob<string>("../../migrations/*.sql", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)
  .map(([path, sql]) => ({ name: path.slice(path.lastIndexOf("/") + 1), sql }))
  .toSorted((a, b) => (a.name < b.name ? -1 : 1));

let migrated: Promise<void> | null = null;

/**
 * A database handle with the schema up to date.
 *
 * `cf deploy` creates the D1 database but doesn't migrate it, and a separate migrate step
 * would need the database's id before the first deploy has made one. So the Worker migrates
 * itself, once per isolate, before the first query.
 */
export async function getDb(d1: D1Database) {
  migrated ??= migrate(d1).catch((error: unknown) => {
    migrated = null;
    throw error;
  });
  await migrated;
  return drizzle(d1, { schema });
}

export async function migrate(d1: D1Database): Promise<void> {
  await d1.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const applied = await appliedNames(d1);
  for (const { name, sql } of MIGRATIONS) {
    if (applied.has(name)) continue;
    try {
      // A batch is one transaction, and the bookkeeping row goes first: if another isolate
      // got here before us, its primary key fails the whole batch and nothing runs twice.
      // eslint-disable-next-line no-await-in-loop
      await d1.batch([
        d1
          .prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)")
          .bind(name, new Date().toISOString()),
        ...sql.split("--> statement-breakpoint").map((statement) => d1.prepare(statement)),
      ]);
    } catch (error) {
      // eslint-disable-next-line no-await-in-loop
      if (!(await appliedNames(d1)).has(name)) throw error;
    }
  }
}

async function appliedNames(d1: D1Database): Promise<Set<string>> {
  const { results } = await d1.prepare("SELECT name FROM _migrations").all<{ name: string }>();
  return new Set(results.map((r) => r.name));
}
