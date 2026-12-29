import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { partitionFor } from "../../api/time.ts";
import type { Methods, Request, Response, Snapshot, Source } from "./worker.ts";

export type { Loaded, Snapshot, Source } from "./worker.ts";

type Args<M extends keyof Methods> = Parameters<Methods[M]>;
type Result<M extends keyof Methods> = Awaited<ReturnType<Methods[M]>>;

type Pending = { resolve: (result: unknown) => void; reject: (error: Error) => void };
let worker: Worker | null = null;
let calls = 0;
const pending = new Map<number, Pending>();

/** The page's one worker, started on first use, and again if it dies. */
function start(): Worker {
  const started = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  started.addEventListener("message", ({ data }: MessageEvent<Response>) => {
    const waiting = pending.get(data.call);
    pending.delete(data.call);
    if ("error" in data) {
      waiting?.reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
    } else {
      waiting?.resolve(data.result);
    }
  });
  // It didn't load, or it ran out of memory. Nothing it was asked will get an answer.
  started.addEventListener("error", (event) => {
    started.terminate();
    worker = null;
    const error = new Error(`The worker failed: ${event.message || "it didn't load"}`);
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  });
  return started;
}

/** Have the worker run one of its methods. */
function ask<M extends keyof Methods>(method: M, ...args: Args<M>): Promise<Result<M>> {
  worker ??= start();
  const to = worker;
  // What comes back is what the method returned.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return new Promise<unknown>((resolve, reject) => {
    const call = calls++;
    pending.set(call, { resolve, reject });
    // eslint-disable-next-line unicorn/require-post-message-target-origin -- a worker has none.
    to.postMessage({ call, method, args } satisfies Request);
  }) as Promise<Result<M>>;
}

/** A timeout has already kept them waiting long enough. */
const retry = (failures: number, error: Error) => error.name !== "TimeoutError" && failures < 3;

/** Every snapshot there is, newest first. */
export function useSnapshots() {
  return useQuery({
    queryKey: ["snapshots"],
    queryFn: () => ask("snapshots"),
    refetchInterval: 5 * 60_000,
    retry,
  });
}

/** A snapshot, downloaded and ready to ask about. */
export function useSnapshot(snapshot: Snapshot) {
  return useQuery({
    queryKey: ["open", snapshot],
    queryFn: () => ask("open", snapshot),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry,
  });
}

/** Something worked out from a snapshot. A snapshot never changes, so neither does the answer. */
export function useAnalysis<M extends keyof Methods>(method: M, ...args: Args<M>) {
  return useQuery({
    queryKey: [method, ...args],
    queryFn: () => ask(method, ...args),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    // Once, in case the worker died. Any other failure is a bug, so let the error boundary show
    // it rather than leave a hole in the page.
    retry: 1,
    throwOnError: true,
  });
}

/**
 * Something worked out from the whole day so far. It's a download the rest of the page can do
 * without, so a failure is for its own section to show.
 */
export function useTrend<M extends "hours" | "movers" | "edits">(method: M, ...args: Args<M>) {
  return useQuery({
    queryKey: [method, ...args],
    queryFn: () => ask(method, ...args),
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry,
  });
}

/** Every answer, a column at a time. */
export function useAnswers(source: Source, seed: number) {
  return useQuery({
    queryKey: ["columns", source, seed],
    queryFn: async () => {
      const { text, ends, ...columns } = await ask("columns", source, seed);
      return { ...columns, text: (row: number) => text.slice(ends[row - 1] ?? 0, ends[row]) };
    },
    staleTime: Infinity,
    structuralSharing: false,
    placeholderData: keepPreviousData,
    retry: 1,
    throwOnError: true,
  });
}
export type Answers = NonNullable<ReturnType<typeof useAnswers>["data"]>;

/** The date Krillion is on. */
export const today = () => partitionFor(new Date()).dt;
