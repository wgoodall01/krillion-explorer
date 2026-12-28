import type { ReactNode } from "react";
import { z } from "zod";
import { DepthChart } from "./charts/DepthChart.tsx";
import { Sankey } from "./charts/Sankey.tsx";
import { type Snapshot, useRows, useSnapshots, today, useJudged } from "./lib/data.ts";
import {
  compact,
  dayLabel,
  percent,
  timeLabel,
  VERDICT_COLORS,
  VERDICT_NAMES,
} from "./lib/format.ts";
import { useParam } from "./lib/hooks.ts";
import { readParquet } from "./lib/init_sql.ts";
import { Advanced } from "./sections/Advanced.tsx";
import { AnswerTable } from "./sections/AnswerTable.tsx";
import { Changes } from "./sections/Changes.tsx";
import { Extremes } from "./sections/Extremes.tsx";
import { Krillions } from "./sections/Krillions.tsx";
import { QuestionBars } from "./sections/QuestionBars.tsx";

const Question = z.object({
  id: z.number(),
  text: z.string(),
  answers: z.number(),
  players: z.number(),
});

const Summary = z.object({
  /** The share of picks, and of distinct answers, in the wrong tier. */
  picks: z.number(),
  answers: z.number(),
  unpicked: z.number(),
  /** Points the average pick got beyond what popularity earned. */
  bonus: z.number(),
});

export function App() {
  const snapshots = useSnapshots();
  const [dt, setDt] = useParam("date");
  const [fetch, setFetch] = useParam("fetch");

  if (snapshots.isPending) return <Notice>Starting DuckDB…</Notice>;
  if (snapshots.isError) {
    return <Notice>Couldn't load the list of snapshots. Reload to try again.</Notice>;
  }
  const all = snapshots.data;
  const now = today();
  // Today in New York by default. Its first snapshot lands at 12:50 AM; until then, the latest.
  const days = [...new Set(all.map((s) => s.dt))];
  const day = days.find((d) => d === (dt ?? now)) ?? days[0];
  const ofDay = all.filter((s) => s.dt === day);
  const snapshot = ofDay.find((s) => s.fetch === fetch) ?? ofDay[0];
  if (!snapshot) return <Notice>No snapshots yet. One is taken at 50 past every hour.</Notice>;

  return (
    <>
      <header className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 pt-6 sm:px-6">
        <p className="font-display text-2xl">Krillion Explorer</p>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <Select
            label="Day"
            value={snapshot.dt}
            onChange={(value) => {
              setFetch(null);
              setDt(value === now ? null : value);
            }}
            options={days.map((d) => [d, d === now ? `Today, ${dayLabel(d)}` : dayLabel(d)])}
          />
          <Select
            label="Snapshot"
            value={snapshot.fetch}
            onChange={(value) => setFetch(value === ofDay[0]?.fetch ? null : value)}
            options={ofDay.map((s) => [s.fetch, `${timeLabel(s.fetch)} ET`])}
          />
        </div>
      </header>
      <Day snapshot={snapshot} first={ofDay.at(-1) ?? snapshot} all={all} />
    </>
  );
}

function Day({
  snapshot,
  first,
  all,
}: {
  snapshot: Snapshot;
  /** The same day's earliest snapshot. */
  first: Snapshot;
  all: readonly Snapshot[];
}) {
  const table = useJudged(snapshot);
  const questions = useRows(Question, `FROM ${readParquet([snapshot.question])} ORDER BY id`);
  if (table.isError || questions.isError) {
    return <Notice>Couldn't load this snapshot. Reload to try again.</Notice>;
  }
  if (!table.data || !questions.data) return <Notice>Loading the snapshot…</Notice>;
  return (
    <Report
      table={table.data}
      stale={table.isPlaceholderData}
      questions={questions.data}
      snapshot={snapshot}
      first={first}
      all={all}
    />
  );
}

function Report({
  table,
  stale,
  questions,
  snapshot,
  first,
  all,
}: {
  /** The snapshot, as a local DuckDB table. */
  table: string;
  /** Still showing the last snapshot while this one loads. */
  stale: boolean;
  questions: z.infer<typeof Question>[];
  snapshot: Snapshot;
  first: Snapshot;
  all: readonly Snapshot[];
}) {
  const [q, setQ] = useParam("q");
  const [size, setSize] = useParam("size");
  const [flow, setFlow] = useParam("flow");

  const question = questions.find((x) => String(x.id) === q);
  const only = (id: number) => `(FROM ${table} WHERE id = ${id})`;
  const source = question ? only(question.id) : table;
  const byPicks = size !== "tier";

  const summary = useRows(
    Summary,
    `SELECT sum(players) FILTER (verdict <> 'right') / sum(players)::DOUBLE AS picks,
       count(*) FILTER (verdict <> 'right') / count(*) AS answers,
       count(*) FILTER (players = 0) AS unpicked,
       sum(bonus * players::DOUBLE) / sum(players) AS bonus
     FROM ${source}`,
  );
  const worst = useRows(
    z.object({ id: z.number() }),
    `SELECT id FROM ${table} GROUP BY id
     ORDER BY sum(players) FILTER (verdict <> 'right') / sum(players)::DOUBLE DESC LIMIT 1`,
  );
  const deep = question ?? questions.find((x) => x.id === worst.data?.[0]?.id);
  const [total] = summary.data ?? [];
  if (!total) return <Notice>Counting…</Notice>;

  return (
    <main
      className={`mx-auto max-w-6xl px-4 pb-24 transition-opacity sm:px-6 ${stale ? "opacity-50" : ""}`}
    >
      <section className="pt-10 pb-6">
        <h1 className="max-w-4xl text-5xl sm:text-7xl">
          {percent(total.picks)} of picks were scored in the wrong tier
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">
          Krillion pays more for rarer answers, but it decides what's rare without counting. Here
          its tiers are dealt out again by how many people picked each answer, keeping every tier
          the same size. {payline(total.bonus)}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-y border-line py-3">
        <Select
          label="Question"
          value={question ? String(question.id) : ""}
          onChange={(value) => setQ(value || null)}
          options={[
            ["", "All seven questions"],
            ...questions.map((x): [string, string] => [String(x.id), `${x.id}. ${x.text}`]),
          ]}
        />
        <Select
          label="Size by"
          value={byPicks ? "" : "tier"}
          onChange={(value) => setSize(value || null)}
          options={[
            ["", "Number of picks"],
            ["tier", "Share of each tier"],
          ]}
        />
        <Legend />
      </div>

      <div className="pt-6">
        <Sankey source={source} byPicks={byPicks} selected={flow} onSelect={setFlow} />
        <p className="mt-4 max-w-2xl text-muted">
          By distinct answers rather than picks, {percent(total.answers)} are misplaced.{" "}
          {total.unpicked > 0 &&
            `That leans on the ${compact(total.unpicked)} answers nobody picked: ties count in Krillion's favour. `}
          Select a ribbon to list its answers{" "}
          <a href="#answers" className="text-ink underline underline-offset-4">
            in the table
          </a>
          .
        </p>
      </div>

      {!question && (
        <Section title="Some questions fare worse than others">
          <QuestionBars source={table} questions={questions} onSelect={(id) => setQ(String(id))} />
        </Section>
      )}

      {deep && (
        <Section
          title={`${deep.id}. ${deep.text}`}
          intro={`${question ? "" : "The most misjudged question of the day. "}Every answer, at the depth its picks put it: popular at the top, obscure at the bottom. Dots inside a column's lit box are in the right tier.`}
        >
          <DepthChart source={only(deep.id)} />
        </Section>
      )}

      <Section title="The Krillions weren't that rare">
        <Krillions source={source} questions={questions} />
      </Section>

      <Section title="The worst calls">
        <Extremes source={source} />
      </Section>

      <Section title="Do tiers change during the day?">
        <Changes first={first} latest={snapshot} />
      </Section>

      <Section title="Every answer" id="answers">
        <AnswerTable
          source={source}
          questions={questions}
          flow={flow}
          onClearFlow={() => setFlow(null)}
        />
      </Section>

      <Section
        title="Advanced: ask your own questions"
        intro="This page is a DuckDB session reading public Parquet files, and everything above is a query against it. Use it here, or take it home."
      >
        <Advanced snapshots={all} />
      </Section>
    </main>
  );
}

function payline(bonus: number): string {
  const points = Math.abs(bonus).toFixed(1);
  if (points === "0.0") return "On average, the points come out even.";
  return `The average pick earned ${points} points ${bonus > 0 ? "more" : "less"} than its popularity deserved.`;
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {(["over", "under", "right"] as const).map((v) => (
        <li key={v} className="flex items-center gap-2">
          <span className="size-3 rounded-xs" style={{ background: VERDICT_COLORS[v] }} />
          {VERDICT_NAMES[v]}
        </li>
      ))}
    </ul>
  );
}

function Section({
  title,
  intro,
  id,
  children,
}: {
  title: string;
  intro?: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6 pt-20">
      <h2 className="max-w-3xl text-4xl">{title}</h2>
      {intro && <p className="mt-3 max-w-2xl text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [value: string, label: string][];
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex max-w-full min-w-0 items-center gap-2 text-sm text-muted">
      <span className="shrink-0">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 rounded-md border border-line bg-raised px-3 text-base text-ink"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="grid min-h-dvh place-items-center px-6 text-center text-lg text-muted"
    >
      {children}
    </p>
  );
}
