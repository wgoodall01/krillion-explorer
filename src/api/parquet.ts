import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";
import { parquetRead } from "hyparquet";
import { type ColumnSource, parquetWriteBuffer } from "hyparquet-writer";
import type { AnswerRow, QuestionRow } from "./tables.schema.ts";

export const PARQUET_TYPE = "application/vnd.apache.parquet";

/** Written once and read forever, so worth the effort. Levels 20-22 gain nothing here. */
const LEVEL_ARCHIVE = 19;
/** Built per request, so speed wins. */
const LEVEL_FAST = 3;

function write(columnData: ColumnSource[], level: number): ArrayBuffer {
  return parquetWriteBuffer({
    columnData,
    codec: "ZSTD",
    compressors: {
      ZSTD: (input) =>
        zstdCompressSync(input, { params: { [constants.ZSTD_c_compressionLevel]: level } }),
    },
    // One row group, one page per column: every reader wants the whole file, and a longer
    // run gives zstd more to work with.
    rowGroupSize: 10_000_000,
    pageSize: 1 << 28,
  });
}

/**
 * The answers are nearly all text, so the text decides the size. Sorting by answer and
 * front-coding it (DELTA_BYTE_ARRAY stores only what differs from the previous value) beat
 * everything else tried on 2026-12-28's 121,713 answers:
 *
 *   sort                    encoding                  zstd   size
 *   id, answer              DELTA_BYTE_ARRAY          19     771 KB   <- this
 *   id, score, players      DELTA_BYTE_ARRAY          19     785 KB
 *   id, score, players      DELTA_LENGTH_BYTE_ARRAY   22     831 KB
 *   id, answer              PLAIN                     3     1063 KB
 */
export function answersToParquet(rows: readonly AnswerRow[]): ArrayBuffer {
  const s = rows.toSorted((a, b) => a.id - b.id || compare(a.answer, b.answer));
  return write(
    [
      { name: "id", type: "INT32", nullable: false, data: s.map((r) => r.id) },
      {
        name: "answer",
        type: "STRING",
        nullable: false,
        encoding: "DELTA_BYTE_ARRAY",
        data: s.map((r) => r.answer),
      },
      { name: "tier", type: "STRING", nullable: false, data: s.map((r) => r.tier) },
      { name: "score", type: "INT32", nullable: false, data: s.map((r) => r.score) },
      { name: "players", type: "INT32", nullable: false, data: s.map((r) => r.players) },
      { name: "quip", type: "STRING", nullable: true, data: s.map((r) => r.quip) },
    ],
    LEVEL_ARCHIVE,
  );
}

export function questionsToParquet(rows: readonly QuestionRow[]): ArrayBuffer {
  return write(
    [
      { name: "id", type: "INT32", nullable: false, data: rows.map((r) => r.id) },
      { name: "text", type: "STRING", nullable: false, data: rows.map((r) => r.text) },
      { name: "day_number", type: "INT32", nullable: false, data: rows.map((r) => r.day_number) },
      { name: "revision", type: "STRING", nullable: false, data: rows.map((r) => r.revision) },
      { name: "answers", type: "INT32", nullable: false, data: rows.map((r) => r.answers) },
      { name: "players", type: "INT32", nullable: false, data: rows.map((r) => r.players) },
      {
        name: "counts_as_of",
        type: "TIMESTAMP",
        nullable: false,
        data: rows.map((r) => r.counts_as_of),
      },
    ],
    LEVEL_ARCHIVE,
  );
}

type Column<Row> = { [K in keyof Row & string]: [K, "STRING" | "INT32"] }[keyof Row & string];

/** Any small table, compressed for speed. */
export function toParquet<Row extends Record<string, string | number | null>>(
  rows: readonly Row[],
  columns: readonly Column<Row>[],
): ArrayBuffer {
  return write(
    columns.map(([name, type]) => ({ name, type, data: rows.map((r) => r[name] ?? null) })),
    LEVEL_FAST,
  );
}

/** Code-unit order: deterministic, and what puts shared prefixes next to each other. */
export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Columns of one of our files as plain arrays, which take far less memory than rows. */
export async function readColumns(file: ArrayBuffer, columns: readonly string[]) {
  const read: Record<string, unknown[]> = {};
  await parquetRead({
    file,
    columns: [...columns],
    compressors: { ZSTD: (input) => new Uint8Array(zstdDecompressSync(input)) },
    onChunk: ({ columnName, columnData }) => {
      const chunk = Array.isArray(columnData) ? columnData : Array.from<unknown>(columnData);
      read[columnName] = read[columnName]?.concat(chunk) ?? chunk;
    },
  });
  return read;
}
