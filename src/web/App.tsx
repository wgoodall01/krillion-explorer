import type { ReactNode } from "react";
import { z } from "zod";
import { Tier } from "../api/tables.schema.ts";
import { DepthChart } from "./charts/DepthChart.tsx";
import { Sankey } from "./charts/Sankey.tsx";
import { type Snapshot, useRows, useSnapshots, today, useJudged, parquet } from "./lib/data.ts";
import { compact, dayLabel, percent, timeLabel } from "./lib/format.ts";
import { useParam } from "./lib/hooks.ts";
import { Loader } from "./Loader.tsx";
import { Advanced } from "./sections/Advanced.tsx";
import { AnswerTable } from "./sections/AnswerTable.tsx";
import { Changes } from "./sections/Changes.tsx";
import { Extremes } from "./sections/Extremes.tsx";
import { Krillions } from "./sections/Krillions.tsx";
import { QuestionBars } from "./sections/QuestionBars.tsx";
import { TierLabel } from "./TierLabel.tsx";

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

  if (snapshots.isPending) return <Loader label="initializing..." />;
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
      <Day snapshot={snapshot} first={ofDay.at(-1) ?? snapshot} />
    </>
  );
}

function Day({ snapshot, first }: { snapshot: Snapshot; first: Snapshot }) {
  const table = useJudged(snapshot);
  const questions = useRows(Question, `FROM ${parquet(snapshot.question)} ORDER BY id`);
  if (table.isError || questions.isError) {
    return <Notice>Couldn't load this snapshot. Reload to try again.</Notice>;
  }
  if (!table.data || !questions.data) return <Loader label="loading data..." />;
  return (
    <Report
      table={table.data}
      stale={table.isPlaceholderData}
      questions={questions.data}
      snapshot={snapshot}
      first={first}
    />
  );
}

function Report({
  table,
  stale,
  questions,
  snapshot,
  first,
}: {
  /** The snapshot, as a local DuckDB table. */
  table: string;
  /** Still showing the last snapshot while this one loads. */
  stale: boolean;
  questions: z.infer<typeof Question>[];
  snapshot: Snapshot;
  first: Snapshot;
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
  const [total] = summary.data ?? [];
  if (!total) return <Loader label="loading data..." />;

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
        {flow && <FlowChip flow={flow} onClear={() => setFlow(null)} />}
      </div>

      <div id="depth" className="scroll-mt-6 pt-6">
        <DepthChart source={source} questions={questions} flow={flow} />
        <p className="mt-4 max-w-2xl text-muted">
          Every answer, in the column of the tier Krillion gave it and at the depth its picks put
          it. Its color is the tier those picks earned, so a dot that doesn't match its column is in
          the wrong one. The exception is yellow at one pick or none: any of those could have been
          the Krillion. {!question && "Each column has a strip for every question, 1 to 7."}
        </p>
      </div>

      <Section title="Where each tier's answers belong">
        <Select
          label="Size by"
          value={byPicks ? "" : "tier"}
          onChange={(value) => setSize(value || null)}
          options={[
            ["", "Number of picks"],
            ["tier", "Share of each tier"],
          ]}
        />
        <div className="h-6" />
        <Sankey source={source} byPicks={byPicks} selected={flow} onSelect={setFlow} />
        <p className="mt-4 max-w-2xl text-muted">
          By distinct answers rather than picks, {percent(total.answers)} are misplaced.{" "}
          {total.unpicked > 0 &&
            `That leans on the ${compact(total.unpicked)} answers nobody picked: ties count in Krillion's favor. `}
          Select a ribbon to pick out its answers{" "}
          <a href="#depth" className="text-ink underline underline-offset-4">
            in the chart above
          </a>{" "}
          and{" "}
          <a href="#answers" className="text-ink underline underline-offset-4">
            in the table
          </a>
          .
        </p>
      </Section>

      {!question && (
        <Section
          title="Some questions fare worse than others"
          intro="The share of each question's picks that landed in the wrong tier, by the tier Krillion gave them."
        >
          <QuestionBars
            source={table}
            questions={questions}
            onSelect={(id) => {
              setQ(String(id));
              document.querySelector("#depth")?.scrollIntoView();
            }}
          />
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
        <Advanced />
      </Section>

      <footer className="pt-20 text-sm text-muted">
        A fan project, not affiliated with{" "}
        <a href="https://krillion.io" className="underline underline-offset-4">
          Krillion
        </a>
        . The tier icons are Krillion's.
      </footer>
    </main>
  );
}

function payline(bonus: number): string {
  const points = Math.abs(bonus).toFixed(1);
  if (points === "0.0") return "On average, the points come out even.";
  return `The average pick earned ${points} points ${bonus > 0 ? "more" : "less"} than its popularity deserved.`;
}

/** The selected ribbon, which both the depth chart and the table follow. */
function FlowChip({ flow, onClear }: { flow: string; onClear: () => void }) {
  const [from, to] = flow.split(".").map((tier) => Tier.safeParse(tier).data);
  if (!from || !to) return null;
  return (
    <button
      type="button"
      onClick={onClear}
      className="cursor-pointer rounded-md border border-line px-3 text-sm hover:bg-raised"
    >
      <TierLabel tier={from} /> to <TierLabel tier={to} /> <span aria-hidden>×</span>
      <span className="sr-only">, show every answer</span>
    </button>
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
