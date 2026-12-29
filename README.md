# Krillion Explorer

[Krillion](https://krillion.io) is a daily quiz that awards more points for rarer answers, but it decides
what's rare without counting. This takes an hourly snapshot of every answer, its tier and how
many people picked it, and shows how often the tiers and the picks disagree.

It's one Cloudflare Worker:

- **`src/api`** is the Worker. A cron trigger wakes a Durable Object at 50 past every hour. It
  reads krillion.io, writes two Parquet files to R2 and lists them in D1.
- **`src/web`** is the site. It downloads one snapshot's Parquet files at a time, and a Web Worker
  decodes them and works everything out.

The tier names, colors and icons (`src/web/icons`) are Krillion's. This is a fan project and isn't
affiliated with it.

`cloudflare.config.ts` describes the deployment, and one Vite build makes both halves of it.

## Develop

Tools come from [mise](https://mise.jdx.dev): Bun and Node. It also puts the project's own `cf`, `vite`, `vitest`, `drizzle-kit`, `oxlint`, `oxfmt` and `tsc` on your `PATH`.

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
`src/api/db/schema.ts`, run `bun run db:generate` and commit the migration.

## Deploy

The first time, with a random `ADMIN_TOKEN=…` in `.env.production.secrets` (gitignored):

```sh
bun run deploy --secrets-file .env.production.secrets
```

That builds, creates the R2 bucket and D1 database if they don't exist, and uploads the Worker
and its secret. The Worker migrates its own database on first use.

After that, pushing to `main` deploys it, through Workers Builds. `cloudflare.config.ts` can't hold
those settings, so they live on the Worker: `bun run build`, then `bun run deploy --prebuilt`, with
a build token that can edit D1. To see or change them:

```sh
tag=$(cf workers list | jq -r '.[] | select(.name == "krillion-explorer").id')
cf builds workers get $tag      # `edit` changes them
cf builds list --worker $tag    # then `cf builds logs <build_uuid>`
```

## Fetch by hand

```sh
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<host>/api/admin/fetch
```

It answers when the fetch is done, with the files written or the error. A manual fetch isn't
retried. The hourly one is, once, five minutes later; a second failure is logged as an error.
Both attempts are rows in `fetches`.

## Data

Everything is public, with no authentication and CORS open.

| Path                           | What                                        | Cached  |
| ------------------------------ | ------------------------------------------- | ------- |
| `/api/files.parquet`           | Every file in the bucket                    | No      |
| `/api/fetches.parquet`         | Every attempt to fetch, and how it went     | No      |
| `/api/derived/<table>.parquet` | A day so far, worked out from its snapshots | 4 hours |
| `/api/data/<filename>`         | One file, byte for byte. Supports `Range`   | A year  |

```
extract/question/dt=YYYY-MM-DD/fetch=HH_MM/question.parquet
extract/answer/dt=YYYY-MM-DD/fetch=HH_MM/answer.parquet
```

The derived tables are `summary` (each question's tiers at each snapshot) and `answers` (each
question's 100 most-picked answers at each snapshot, and any that Krillion added, removed or moved).
Both take `?v=1&dt=YYYY-MM-DD&until=HH:MM`, and cover that day's snapshots up to and including `until`.
Until that snapshot exists they're a 404, which isn't cached. `v` goes up when
what's in them changes, and only the current one works. To add to them, see `src/api/derived.ts`.

`dt` and `fetch` are US Eastern, like the game. `question` is keyed by `(dt, id)`, and
`answer.id` is the question's number. Files are never rewritten.

To query it, download `krillion.sql` from the bottom of the site, which says how to run it. It defines `question` and `answer` (each day's latest fetch),
`question_all` and `answer_all` (every fetch), and `judged_all`:

```sql
SELECT * FROM answer a JOIN question q ON (q.dt, q.id) = (a.dt, a.id);
```

An hour's snapshot is about 770 KB. Krillion also publishes the misspellings it accepts for each
answer, which aren't kept: they'd make it five times the size.
