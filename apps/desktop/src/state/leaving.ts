import { useMemo } from "react";
import { create } from "zustand";
import type { ThreadPage, ThreadSummary } from "@/backend/types";

/** The conversations of several deletions, one entry per deletion. */
export type Deletions = readonly (readonly string[])[];

interface LeavingState {
  /** One entry per deletion under way: the conversations it takes off the lists. */
  batches: Deletions;
  /** The deletions that went through since the app started, without those taken back. */
  gone: Deletions;
}

export const useLeaving = create<LeavingState>()(() => ({ batches: [], gone: [] }));

/**
 * Takes conversations off the lists while the engine and the server still work on them. Returns
 * what ends this: call it once the lists are right again, or to put the rows back. Calling it
 * again does nothing, and another deletion of the same conversation keeps it away.
 */
export function hideThreads(threadIds: readonly string[]): () => void {
  const batch = [...threadIds];
  useLeaving.setState(({ batches }) => ({ batches: [...batches, batch] }));
  return () => useLeaving.setState(({ batches }) => ({ batches: batches.filter((other) => other !== batch) }));
}

/** The conversations the lists leave out right now. */
export function useHiddenThreads(): ReadonlySet<string> {
  const batches = useLeaving((s) => s.batches);
  return useMemo(() => new Set(batches.flat()), [batches]);
}

/** Loaded list pages without these conversations; the same object when there are none to drop. */
export function withoutThreads<Data extends { pages: ThreadPage[] }>(data: Data, ids: ReadonlySet<string>): Data {
  if (ids.size === 0) return data;
  const pages = data.pages.map((page) => ({ ...page, threads: page.threads.filter((thread) => !ids.has(thread.id)) }));
  return { ...data, pages };
}

/**
 * Notes that a deletion went through, for results kept outside the lists' queries, like the server
 * search on a phone. Returns what takes that back, for when the mail has been moved back.
 */
export function markGone(threadIds: readonly string[]): () => void {
  const deletion = [...threadIds];
  useLeaving.setState(({ gone }) => ({ gone: [...gone, deletion] }));
  return () => useLeaving.setState(({ gone }) => ({ gone: gone.filter((other) => other !== deletion) }));
}

/** The deletions that went through so far. Take this before asking for results that are then kept. */
export function goneSoFar(): Deletions {
  return useLeaving.getState().gone;
}

/**
 * Kept results without the conversations being deleted right now and those deleted since they were
 * asked for (`before`, from `goneSoFar`). Null without results.
 */
export function useStillThere(kept: { threads: ThreadSummary[]; before: Deletions } | null): ThreadSummary[] | null {
  const hidden = useHiddenThreads();
  const gone = useLeaving((s) => s.gone);
  if (!kept) return null;
  const since = new Set(gone.filter((deletion) => !kept.before.includes(deletion)).flat());
  return kept.threads.filter((thread) => !hidden.has(thread.id) && !since.has(thread.id));
}
