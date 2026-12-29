import { describe, expect, it } from "vitest";
import type { SummaryRow, Tier } from "../../api/tables.schema.ts";
import {
  columns,
  edits,
  extremes,
  flows,
  hours,
  judge,
  movers,
  robberies,
  search,
  seedFrom,
  summary,
} from "./analysis.ts";
import { downloadSql } from "./krillion_sql.ts";
import { POINTS } from "./tiers.ts";

type Row = [answer: string, tier: Tier, players: number, id?: number];

const judged = (...rows: Row[]) =>
  judge(
    rows.map(([answer, tier, players, id = 1]) => ({
      id,
      answer,
      tier,
      score: POINTS[tier],
      players,
    })),
  );

describe("judge", () => {
  it("finds nothing wrong when tiers already follow picks", () => {
    expect(judged(["a", "plankton", 9], ["b", "rare", 5], ["c", "krillion", 1])).toMatchObject([
      { answer: "a", rank: 1, earned: "plankton", bonus: 0, verdict: "right" },
      { answer: "b", rank: 2, earned: "rare", bonus: 0, verdict: "right" },
      { answer: "c", rank: 3, earned: "krillion", bonus: 0, verdict: "right" },
    ]);
  });

  it("deals Krillion's own tier sizes out by picks", () => {
    const rows = judged(
      ["Mexico", "plankton", 5],
      ["Bhutan", "krillion", 90],
      ["Peru", "rare", 20],
    );
    expect(rows).toMatchObject([
      { answer: "Bhutan", earned: "plankton", bonus: 90, verdict: "over" },
      { answer: "Peru", earned: "rare", bonus: 0, verdict: "right" },
      { answer: "Mexico", earned: "krillion", bonus: -90, verdict: "under" },
    ]);
  });

  it("settles ties in Krillion's favour", () => {
    const rows = judged(["a", "krillion", 0], ["b", "deepcut", 0], ["c", "rare", 0]);
    expect(rows).toMatchObject(rows.map(() => ({ verdict: "right" })));
  });

  it("judges each question on its own", () => {
    const rows = judged(
      ["a", "plankton", 9],
      ["b", "rare", 5],
      ["c", "plankton", 900, 2],
      ["d", "rare", 500, 2],
    );
    expect(rows).toHaveLength(4);
    expect(rows).toMatchObject(rows.map(() => ({ verdict: "right" })));
  });
});

it("copes with a question nobody has answered yet", () => {
  expect(summary(judged(["a", "krillion", 0]))).toEqual({ picks: 0, answers: 0, unpicked: 1 });
});

it("sizes flows by picks, or shares each tier equally among its answers", () => {
  const rows = judged(["a", "plankton", 1], ["b", "plankton", 9], ["c", "krillion", 5]);
  const size = (byPicks: boolean) =>
    Object.fromEntries(flows(rows, byPicks).map((f) => [`${f.from}.${f.to}`, f.value]));
  expect(size(true)).toEqual({
    "plankton.plankton": 9,
    "plankton.krillion": 1,
    "krillion.plankton": 5,
  });
  expect(size(false)).toEqual({
    "plankton.plankton": 0.5,
    "plankton.krillion": 0.5,
    "krillion.plankton": 1,
  });
});

it("finds robberies, lowest tier first and from different questions", () => {
  const rows = judged(
    ["a", "plankton", 1],
    ["b", "plankton", 1],
    ["c", "rare", 1],
    ["d", "krillion", 1],
    ["e", "plankton", 1, 2],
    ["f", "rare", 0, 2],
  );
  const found = robberies(rows, 0, 3);
  expect(found).toMatchObject({ unique: 5, share: 1, robbed: 0.8 });
  expect(found.worst.map((a) => [a.tier, a.id])).toEqual([
    ["plankton", 1],
    ["plankton", 2],
    ["plankton", 1],
  ]);
});

const tierAt = (fetch: string, id: number, tier: Tier, players: number): SummaryRow => ({
  dt: "2026-12-29",
  fetch,
  id,
  tier,
  score: POINTS[tier],
  answers: 1,
  players,
  unpicked: 0,
  unique: 0,
});
const follow = (fetch: string, answer: string, players: number, change?: "moved" | "added") => ({
  dt: "2026-12-29",
  fetch,
  id: 1,
  answer,
  tier: "deepcut" as const,
  score: 85,
  players,
  change: change ?? null,
  was: change === "moved" ? ("rare" as const) : null,
});

describe("trends", () => {
  it("scores each span by the picks that came in during it", () => {
    const rows = [
      tierAt("00_50", 1, "plankton", 10),
      tierAt("00_50", 2, "rare", 5),
      tierAt("01_50", 1, "plankton", 10),
      tierAt("01_50", 1, "krillion", 30),
      tierAt("01_50", 2, "rare", 6),
    ];
    expect(hours(rows, null)).toEqual([
      { from: "00_00", to: "00_50", picks: 15, points: 70 },
      { from: "00_50", to: "01_50", picks: 31, points: 160 },
    ]);
    expect(hours(rows, 2).map((h) => h.points)).toEqual([60, 60]);
  });

  it("folds snapshots minutes apart into one, keeping the last", () => {
    const rows = ["01_50", "02_50", "02_53"].map((f, i) => tierAt(f, 1, "rare", i + 1));
    expect(hours(rows, null).map((h) => h.to)).toEqual(["01_50", "02_53"]);
  });

  it("finds the answers whose share swung, in order of their peaks", () => {
    const times = ["00_50", "01_50", "02_50"];
    const summaries = times.map((f, i) => tierAt(f, 1, "rare", 100 * (i + 1)));
    const answers = [
      ...[50, 100, 150].map((n, i) => follow(times[i] ?? "", "steady", n)),
      ...[0, 0, 40].map((n, i) => follow(times[i] ?? "", "late", n)),
      ...[40, 40, 40].map((n, i) => follow(times[i] ?? "", "early", n)),
    ];
    const found = movers(summaries, answers, null, 2).movers;
    expect(found).toMatchObject([
      { answer: "early", shares: [0.4, 0, 0], peak: 0 },
      { answer: "late", shares: [0, 0, 0.4], peak: 2 },
    ]);
  });

  it("lists Krillion's edits, and when they were made", () => {
    const summaries = [tierAt("00_50", 1, "rare", 10), tierAt("01_50", 1, "rare", 25)];
    const answers = [
      follow("00_50", "a", 1),
      follow("01_50", "a", 2, "moved"),
      follow("01_50", "b", 0, "added"),
    ];
    expect(edits(summaries, answers)).toEqual({
      first: "00_50",
      last: "01_50",
      picks: 15,
      edits: [
        {
          from: "00_50",
          to: "01_50",
          added: 1,
          removed: 0,
          moved: [{ id: 1, answer: "a", was: "rare", now: "deepcut" }],
        },
      ],
    });
  });
});

it("searches, sorts and counts what the limit leaves out", () => {
  const rows = judged(["Étretat", "rare", 1], ["Eton", "plankton", 3], ["Zurich", "krillion", 0]);
  const find = (text: string, limit = 50) => {
    const by = { id: null, text, from: undefined, to: undefined, desc: false, limit };
    const { total, rows: found } = search(rows, { ...by, sort: "answer" });
    return { total, found: found.map((a) => [a.answer, a.share]) };
  };
  expect(find("t")).toEqual({
    total: 2,
    found: [
      ["Eton", 0.75],
      ["Étretat", 0.25],
    ],
  });
  expect(find("", 1)).toEqual({ total: 3, found: [["Eton", 0.75]] });
});

it("packs every answer's text so it can be cut out again", () => {
  const { text, ends } = columns(
    judged(["Çatal", "rare", 9], ["", "rare", 5], ["🦐!", "rare", 1]),
    0,
  );
  const cut = Array.from(ends, (end, i) => text.slice(ends[i - 1] ?? 0, end));
  expect(cut).toEqual(["Çatal", "", "🦐!"]);
});

/** What every section shows. */
const everything = (rows: Row[]) => {
  const all = judged(...rows);
  const by = { id: null, text: "", from: undefined, to: undefined, desc: true, limit: 50 };
  return [
    all,
    extremes(all, 8),
    robberies(all, 1, 3),
    search(all, { ...by, sort: "bonus" }),
    flows(all, true).toSorted((a, b) => (a.from + a.to < b.from + b.to ? -1 : 1)),
  ];
};

describe("the same every time", () => {
  const ties = Array.from({ length: 40 }, (_, i): Row => {
    const tier = i % 2 ? "plankton" : "rare";
    return [`answer ${i}`, tier, 1, 1 + (i % 4)];
  });

  it("settles ties the same way whatever order the answers come in", () => {
    expect(everything(ties.toReversed())).toEqual(everything(ties));
  });

  it("seeds a day's randomness from its questions, in order", async () => {
    const [one, two] = [
      { id: 1, text: "Name a fish" },
      { id: 2, text: "Name a boat" },
    ];
    const seed = await seedFrom([one, two]);
    expect(await seedFrom([two, one])).toBe(seed);
    const other = await seedFrom([one, { id: 2, text: "Name a coat" }]);
    expect(other).not.toBe(seed);

    const rows = judged(...ties);
    expect(columns(rows, seed)).toEqual(columns(rows, seed));
    expect(columns(rows, other).across).not.toEqual(columns(rows, seed).across);
    expect(robberies(rows, other, 3).worst).not.toEqual(robberies(rows, seed, 3).worst);
  });
});

it("the download points at the site it came from", () => {
  expect(downloadSql("https://krillion.example")).toContain(
    "SET VARIABLE api = 'https://krillion.example/api';",
  );
});
