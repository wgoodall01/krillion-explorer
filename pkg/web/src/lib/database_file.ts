import { DuckDBAccessMode } from "@duckdb/duckdb-wasm";
import type { Snapshot } from "./data.ts";
import { instantiate } from "./duckdb.ts";
import { appendSql, fileViewsSql } from "./init_sql.ts";

const NAME = "krillion.duckdb";

/**
 * Build a DuckDB database with the last `days` days in it, and save it to disk.
 *
 * `answer_all` and `question_all` are real tables and the rest are views over them, so the file
 * needs no network and no extensions.
 *
 * It's built in a DuckDB of its own, so the page's session stays free to answer queries, and in
 * the browser's private file system (OPFS) rather than in memory. That isn't only about size:
 * DuckDB-Wasm keeps an exclusive lock on an in-memory database file for good, so
 * `copyFileToBuffer` can't read it back, even once it's detached. OPFS also needs a build newer
 * than the one npm calls `latest`, which creates the file and never writes to it. See
 * https://duckdb.org/2026/09/18/opfs-wasm.
 */
export async function downloadDatabase(
  snapshots: readonly Snapshot[],
  days: number,
  onProgress: (share: number) => void,
): Promise<void> {
  // Newest first, as the index lists them.
  const byDay = [...Map.groupBy(snapshots, (s) => s.dt).values()].slice(0, days).toReversed();
  const disk = await navigator.storage.getDirectory();
  await cleanUp(disk);

  const db = await instantiate();
  try {
    await db.open({ path: `opfs://${NAME}`, accessMode: DuckDBAccessMode.READ_WRITE });
    const conn = await db.connect();
    // A day at a time, to keep the sort in memory to one day's rows.
    for (const [i, day] of byDay.entries()) {
      const questions = day.map((s) => s.question);
      const answers = day.map((s) => s.answer);
      // eslint-disable-next-line no-await-in-loop
      await conn.query(appendSql("question_all", questions) + appendSql("answer_all", answers));
      onProgress((i + 1) / byDay.length);
    }
    await conn.query(fileViewsSql);
    // What's in the write-ahead log isn't in the file.
    await conn.query("CHECKPOINT");
    await conn.close();
  } finally {
    await db.terminate();
  }
  save(await (await disk.getFileHandle(NAME)).getFile());
}

/**
 * Delete the last build. It can't be done as soon as it's saved, because the browser is still
 * copying from it and doesn't say when it's finished, so one is left behind until the next.
 */
async function cleanUp(disk: FileSystemDirectoryHandle): Promise<void> {
  for (const suffix of ["", ".wal", ".wal.checkpoint", ".wal.recovery"]) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await disk.removeEntry(NAME + suffix);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") continue;
      throw new Error("Another tab is building this file.", { cause: error });
    }
  }
}

function save(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = NAME;
  link.click();
  // The browser reads the blob after `click` returns, so it can't be let go right away.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
