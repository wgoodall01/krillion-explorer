import { describe, expect, it } from "vitest";
import type { Tier } from "../../api/tables.schema.ts";
import {
  changes,
  columns,
  extremes,
  flows,
  judge,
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

it("compares the answers in both snapshots", () => {
  const before = judged(["a", "rare", 1], ["b", "plankton", 5], ["gone", "rare", 7]);
  const after = judged(["a", "krillion", 4], ["b", "plankton", 6], ["new", "rare", 100]);
  expect(changes(before, after, 20)).toEqual({
    moved: 1,
    picks: 4,
    moves: [{ id: 1, answer: "a", was: "rare", now: "krillion" }],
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
  const later = judged(...rows.map(([a, , n, id]): Row => [a, "deepcut", n, id]));
  return [
    all,
    extremes(all, 8),
    robberies(all, 1, 3),
    changes(all, later, 20),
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
