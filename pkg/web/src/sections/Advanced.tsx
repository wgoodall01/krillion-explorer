import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import type { Snapshot } from "../lib/data.ts";
import { downloadDatabase } from "../lib/database_file.ts";
import { query } from "../lib/duckdb.ts";
import { percent } from "../lib/format.ts";
import { downloadSql } from "../lib/init_sql.ts";

const LIMIT = 200;
const EXAMPLE = `SELECT q.text, a.answer, a.tier, a.players
FROM answer a JOIN question q ON (q.dt, q.id) = (a.dt, a.id)
WHERE a.tier = 'krillion'
ORDER BY q.dt DESC, q.id`;

const BUTTON =
  "min-h-10 cursor-pointer rounded-md bg-ink px-4 font-semibold text-sea hover:bg-white disabled:cursor-default disabled:opacity-60";

const VIEWS = [
  ["answer", "Every answer, from each day's latest fetch"],
  ["question", "Every question, from each day's latest fetch"],
  ["answer_all", "Every answer, from every hourly fetch"],
  ["question_all", "Every question, from every hourly fetch"],
  ["judged_all", "answer_all, plus the tier each answer's picks earned"],
] as const;

export function Advanced({ snapshots }: { snapshots: readonly Snapshot[] }) {
  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[1fr_2fr]">
      <div>
        <h3 className="text-lg font-semibold">On your machine</h3>
        <p className="mt-2 text-muted">
          A script that sets up these views in your own DuckDB. Data downloads as you query it. Run
          it again to pick up new fetches.
        </p>
        <DownloadScript />
        <pre className="mt-3 overflow-x-auto rounded-md bg-raised p-3 text-sm">
          duckdb -init krillion.sql
        </pre>
        <p className="mt-8 text-muted">
          Or a database file with the data inside. It's put together in your browser and works
          offline.
        </p>
        <DownloadDatabase snapshots={snapshots} />
        <pre className="mt-3 overflow-x-auto rounded-md bg-raised p-3 text-sm">
          duckdb krillion.duckdb
        </pre>
        <dl className="mt-6 text-sm">
          {VIEWS.map(([name, what]) => (
            <div key={name} className="border-t border-line py-2">
              <dt className="font-mono">{name}</dt>
              <dd className="text-muted">{what}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Console />
    </div>
  );
}

function DownloadScript() {
  // Never revoked: it's a few kilobytes, wanted for as long as the page is open.
  const [url] = useState(() =>
    URL.createObjectURL(new Blob([downloadSql(location.origin)], { type: "application/sql" })),
  );
  return (
    <a href={url} download="krillion.sql" className={`mt-4 inline-flex items-center ${BUTTON}`}>
      Download krillion.sql
    </a>
  );
}

function DownloadDatabase({ snapshots }: { snapshots: readonly Snapshot[] }) {
  const [days, setDays] = useState(Infinity);
  const [progress, setProgress] = useState(0);
  const recorded = new Set(snapshots.map((s) => s.dt)).size;
  const build = useMutation({
    mutationFn: () => {
      setProgress(0);
      return downloadDatabase(snapshots, days, setProgress);
    },
  });
  const building = progress > 0 ? `Building, ${percent(progress)}` : "Building…";
  const label = build.isPending ? building : "Download krillion.duckdb";
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={build.isPending}
          onClick={() => build.mutate()}
          className={BUTTON}
        >
          {label}
        </button>
        <select
          aria-label="Days to include"
          value={days}
          disabled={build.isPending}
          onChange={(e) => setDays(Number(e.target.value))}
          className="rounded-md border border-line bg-raised px-3"
        >
          <option value={Infinity}>Every day</option>
          {[30, 7, 1]
            .filter((n) => n < recorded)
            .map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "Latest day" : `Last ${n} days`}
              </option>
            ))}
        </select>
      </div>
      {build.isError && (
        <p role="alert" className="mt-3 text-sm">
          Couldn't build the file. {recorded > 1 && "Trying fewer days might help. "}
          <span className="text-muted">{build.error.message}</span>
        </p>
      )}
    </>
  );
}

function Console() {
  const [sql, setSql] = useState(EXAMPLE);
  // Everything comes back as text, so any type can be shown without knowing about it.
  const run = useMutation({
    mutationFn: () =>
      query(
        z.record(z.string(), z.string().nullable()),
        `SELECT COLUMNS(*)::VARCHAR FROM (\n${sql.trim().replace(/;+$/, "")}\n) LIMIT ${LIMIT}`,
      ),
  });
  const columns = Object.keys(run.data?.[0] ?? {});
  return (
    <div className="min-w-0">
      <h3 className="text-lg font-semibold">On this page</h3>
      <form
        className="mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <textarea
          id="sql"
          aria-label="SQL query"
          value={sql}
          onChange={(e) => setSql(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) run.mutate();
          }}
          rows={6}
          spellCheck={false}
          className="block w-full rounded-md border border-line bg-raised p-3 font-mono text-sm leading-relaxed"
        />
        <button
          type="submit"
          disabled={run.isPending}
          className="mt-3 cursor-pointer rounded-md border border-line px-4 hover:bg-raised disabled:opacity-50"
        >
          {run.isPending ? "Running…" : "Run query"}
        </button>
      </form>
      {run.isError && (
        <pre role="alert" className="mt-4 overflow-x-auto text-sm whitespace-pre-wrap">
          {run.error.message}
        </pre>
      )}
      {run.data && (
        <div className="mt-4 max-h-96 overflow-auto">
          {run.data.length === 0 && <p className="text-muted">No rows.</p>}
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                {columns.map((c) => (
                  <th key={c} className="py-1.5 pr-4 font-normal">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {run.data.map((row, i) => (
                // Rows of an arbitrary query have no identity but their position.
                // eslint-disable-next-line react/no-array-index-key
                <tr key={i} className="border-t border-line align-baseline">
                  {columns.map((c) => (
                    <td key={c} className="py-1.5 pr-4">
                      {row[c]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {run.data.length === LIMIT && (
            <p className="py-2 text-sm text-muted">Only the first {LIMIT} rows are shown.</p>
          )}
        </div>
      )}
    </div>
  );
}
