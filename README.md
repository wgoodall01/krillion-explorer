# Krillion Explorer

[Krillion](https://krillion.io) is a daily quiz that pays more for rarer answers, but it decides
what's rare without counting. This takes an hourly snapshot of every answer, its tier and how
many people picked it, and shows how often the tiers and the picks disagree.

It's one Cloudflare Worker:

- **`pkg/api`** is the Worker. A cron trigger wakes a Durable Object at 50 past every hour. It
  reads krillion.io, writes two Parquet files to R2 and lists them in D1.
- **`pkg/web`** is the site. It runs DuckDB in the browser, and every chart is a SQL query over
  those Parquet files.

`cloudflare.config.ts` describes the whole thing, so it's at the root. Each package has its own
`vite.config.ts`. The one at the root only points `cf` to the Worker's.

## Develop

Tools come from [mise](https://mise.jdx.dev): Bun, Node and the DuckDB CLI. It also puts the
project's own `cf`, `vite`, `vitest`, `drizzle-kit`, `oxlint`, `oxfmt` and `tsc` on your `PATH`.

```sh
mise trust && mise install
bun install
cp .env.example .dev.vars   # then set ADMIN_TOKEN to anything
bun run dev
```

The local bucket starts empty, so take a snapshot. This reads the real krillion.io and writes
locally:

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:5173/api/admin/fetch
```

`bun run types` regenerates `Env` from the config; run it before `bun run lint` in a fresh
checkout. `bun run test` and `bun run fmt` do what they say. After editing
`pkg/api/src/db/schema.ts`, run `bun run db:generate` and commit the migration.

## Deploy

The first time, with a random `ADMIN_TOKEN=…` in `.env.production.secrets` (gitignored):

```sh
bun run deploy --secrets-file .env.production.secrets
```

That builds, creates the R2 bucket and D1 database if they don't exist, and uploads the Worker
and its secret. The Worker migrates its own database on first use. After that, `bun run deploy`
is enough.

To deploy on push, connect the repository under the Worker's **Settings > Builds**. These can't
be set from `cloudflare.config.ts`:

| Setting                            | Value                           |
| ---------------------------------- | ------------------------------- |
| Root directory                     | `/`                             |
| Build command                      | `bun run build`                 |
| Deploy command                     | `bun run deploy --prebuilt`     |
| Builds for non-production branches | Off                             |
| Build variable `CF_SEND_TELEMETRY` | `false`                         |
| API token                          | The generated one, plus D1 Edit |

## Fetch by hand

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<host>/api/admin/fetch
```

It answers when the fetch is done, with the files written or the error. A manual fetch isn't
retried. The hourly one is, once, five minutes later; a second failure is logged as an error.
Both attempts are rows in `fetches`.

## Data

Everything is public, with no authentication and CORS open.

| Path                   | What                                      | Cached |
| ---------------------- | ----------------------------------------- | ------ |
| `/api/files.parquet`   | Every file in the bucket                  | No     |
| `/api/fetches.parquet` | Every attempt to fetch, and how it went   | No     |
| `/api/data/<filename>` | One file, byte for byte. Supports `Range` | A year |

```
extract/question/dt=YYYY-MM-DD/fetch=HH_MM/question.parquet
extract/answer/dt=YYYY-MM-DD/fetch=HH_MM/answer.parquet
```

`dt` and `fetch` are US Eastern, like the game. `question` is keyed by `(dt, id)`, and
`answer.id` is the question's number. Files are never rewritten.

To query it, download `krillion.sql` from the bottom of the site and run
`duckdb -init krillion.sql`. It defines `question` and `answer` (each day's latest fetch),
`question_all` and `answer_all` (every fetch), and `judged_all`:

```sql
SELECT * FROM answer a JOIN question q ON (q.dt, q.id) = (a.dt, a.id);
```

An hour's snapshot is about 770 KB. Krillion also publishes the misspellings it accepts for each
answer, which aren't kept: they'd make it five times the size.
