/**
 * The `.sql` file people can download, to query the data themselves. It has these views:
 *
 *   question_all, answer_all   every fetch of every day
 *   question, answer           each day's latest fetch
 *   judged_all                 answer_all, with the tiers dealt out again by picks
 */

/** The index first: it's what tells the views which files exist. */
const indexSql = (origin: string) => `\
SET VARIABLE api = '${origin}/api';

-- Every file there is. HTTP has no directory listing, so the site publishes one.
CREATE OR REPLACE TABLE files AS
SELECT *, getvariable('api') || '/data/' || filename AS url
FROM read_parquet(getvariable('api') || '/files.parquet');
`;

/**
 * The same as `judge` in `analysis.ts`, which explains it. Change both together.
 *
 * Two sorted lists unnested side by side, not a self-join, which wouldn't push a filter on dt
 * and "fetch" through to both sides, so looking at one fetch downloaded every one.
 */
const JUDGE = `\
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
 * Needs at least one row in `files`: a view can't read from no files.
 *
 * The views read their file lists from variables, and the order here matters. Creating a view
 * checks every file it would read, at a request each. So the views are made while each list holds
 * a single file, and the lists are filled in after: startup costs the same however much history
 * there is.
 */
const viewsSql = `\
-- One file each for now: creating a view checks every file it covers. The full lists follow.
SET VARIABLE question_all = (SELECT [min(url)] FROM files WHERE table_name = 'question');
SET VARIABLE answer_all = (SELECT [min(url)] FROM files WHERE table_name = 'answer');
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
SET VARIABLE question_all = (SELECT list(url ORDER BY url) FROM files WHERE table_name = 'question');
SET VARIABLE answer_all = (SELECT list(url ORDER BY url) FROM files WHERE table_name = 'answer');
-- Each day's latest fetch.
SET VARIABLE question = (SELECT list(url ORDER BY url) FROM (
  SELECT arg_max(url, "fetch") AS url FROM files WHERE table_name = 'question' GROUP BY dt
));
SET VARIABLE answer = (SELECT list(url ORDER BY url) FROM (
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
ORDER BY q.dt, q.id, a.answer;
`;
