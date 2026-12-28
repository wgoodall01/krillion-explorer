/**
 * The session every query runs in, here and in the `.sql` file people can download. One
 * definition, so a query that works on the page works at home.
 *
 *   question_all, answer_all   every fetch of every day
 *   question, answer           each day's latest fetch
 *   judged_all                 answer_all, with the tiers dealt out again by picks
 */

/** The index first: it's what tells the views which files exist. */
export const indexSql = (origin: string) => `\
SET VARIABLE api = '${origin}/api';

-- Every file there is. HTTP has no directory listing, so the site publishes one.
CREATE OR REPLACE TABLE files AS
SELECT *, getvariable('api') || '/data/' || filename AS url
FROM read_parquet(getvariable('api') || '/files.parquet');
`;

/**
 * Hand the tiers out again, by picks.
 *
 * Within a question, line the answers up twice: by picks, and by Krillion's own scores. The
 * nth most-picked answer earns the tier of the nth in Krillion's order. That keeps every tier
 * the size Krillion made it, so any difference is about which answers, not how many.
 *
 * Ties on picks are lined up in Krillion's order. Half of all answers have no picks at all, so
 * ties are common, and this settles every one of them in Krillion's favour.
 *
 * Two sorted lists unnested side by side, not a self-join: DuckDB wouldn't push a filter on dt
 * and "fetch" through to both sides, so looking at one fetch downloaded every one.
 */
export const JUDGE = `\
-- The tiers dealt out again by picks: the nth most-picked answer earns the nth tier. Tiers
-- keep the sizes Krillion gave them, and ties go Krillion's way.
CREATE OR REPLACE MACRO judge(tbl) AS TABLE
WITH dealt AS (
  SELECT dt, "fetch", id,
    unnest(range(1, count(*) + 1)) AS rank,
    unnest(list(struct_pack(answer, tier, score, players) ORDER BY players DESC, score, answer))
      AS a,
    unnest(list(struct_pack(tier, score) ORDER BY score, answer)) AS b
  FROM query_table(tbl)
  GROUP BY dt, "fetch", id
)
SELECT dt, "fetch", id, a.answer, a.players, rank, a.tier, a.score, b.tier AS earned,
  a.score - b.score AS bonus,
  CASE WHEN a.score > b.score THEN 'over' WHEN a.score < b.score THEN 'under' ELSE 'right' END
    AS verdict
FROM dealt;
`;

/**
 * Needs at least one row in `files`: DuckDB can't read a table from no files.
 *
 * The views read their file lists from variables, and the order here matters. Creating a view
 * makes DuckDB check every file it would read, which in the browser is one blocking request
 * each. So the views are made while each list holds a single file, and the lists are filled in
 * after: startup costs the same however much history there is.
 */
export const viewsSql = `\
-- One file each for now: creating a view checks every file it covers. The full lists follow.
SET VARIABLE question_all = (SELECT [any_value(url)] FROM files WHERE table_name = 'question');
SET VARIABLE answer_all = (SELECT [any_value(url)] FROM files WHERE table_name = 'answer');
SET VARIABLE question = getvariable('question_all');
SET VARIABLE answer = getvariable('answer_all');

CREATE OR REPLACE VIEW question_all AS
FROM read_parquet(getvariable('question_all'), hive_partitioning = true);
CREATE OR REPLACE VIEW answer_all AS
FROM read_parquet(getvariable('answer_all'), hive_partitioning = true);
CREATE OR REPLACE VIEW question AS
FROM read_parquet(getvariable('question'), hive_partitioning = true);
CREATE OR REPLACE VIEW answer AS
FROM read_parquet(getvariable('answer'), hive_partitioning = true);

${JUDGE}
CREATE OR REPLACE VIEW judged_all AS
FROM judge('answer_all');

-- Every fetch of every day.
SET VARIABLE question_all = (SELECT list(url) FROM files WHERE table_name = 'question');
SET VARIABLE answer_all = (SELECT list(url) FROM files WHERE table_name = 'answer');
-- Each day's latest fetch.
SET VARIABLE question = (SELECT list(url) FROM (
  SELECT arg_max(url, "fetch") AS url FROM files WHERE table_name = 'question' GROUP BY dt
));
SET VARIABLE answer = (SELECT list(url) FROM (
  SELECT arg_max(url, "fetch") AS url FROM files WHERE table_name = 'answer' GROUP BY dt
));
`;

/** The file people download. */
export const downloadSql = (origin: string) => `\
-- Krillion Explorer: ${origin}
--
-- Start a session with:  duckdb -init krillion.sql
-- Run it again to pick up new snapshots, which arrive hourly.
--
--   question_all, answer_all   every fetch of every day
--   question, answer           each day's latest fetch
--   judged_all                 answer_all, with the tiers dealt out again by picks
--
-- Days (dt) and times ("fetch", HH_MM) are US Eastern, like the game. Filter on them
-- where you can: only matching files get downloaded.

${indexSql(origin)}
${viewsSql}
-- For example, every day's Krillions:
SELECT q.dt, q.text, a.answer, a.players
FROM answer a JOIN question q ON (q.dt, q.id) = (a.dt, a.id)
WHERE a.tier = 'krillion'
ORDER BY q.dt, q.id;
`;

/** Several files from the index, as something to select from. */
export const readParquet = (urls: readonly string[]) =>
  `read_parquet([${urls.map((url) => `'${url}'`).join(", ")}], hive_partitioning = true)`;

/**
 * Append files to one of the database file's tables, making the table if it's the first.
 *
 * The order is what keeps the file small. An answer's hourly rows are identical but for the
 * picks, and side by side they compress to almost nothing: a full day is 16 MB this way, and
 * 48 MB in the order it was fetched.
 */
export const appendSql = (table: "answer_all" | "question_all", urls: readonly string[]) => `\
CREATE TABLE IF NOT EXISTS ${table} AS FROM ${readParquet(urls)} LIMIT 0;
INSERT INTO ${table} FROM ${readParquet(urls)}
ORDER BY dt, id, ${table === "answer_all" ? "answer, " : ""}"fetch";
`;

/** The rest of the database file: the same views as a live session, over its own tables. */
export const fileViewsSql = `\
CREATE VIEW question AS
FROM question_all WHERE (dt, "fetch") IN (SELECT (dt, max("fetch")) FROM question_all GROUP BY dt);
CREATE VIEW answer AS
FROM answer_all WHERE (dt, "fetch") IN (SELECT (dt, max("fetch")) FROM answer_all GROUP BY dt);
${JUDGE}
CREATE VIEW judged_all AS
FROM judge('answer_all');
`;
