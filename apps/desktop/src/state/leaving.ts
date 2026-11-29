import { useMemo } from "react";
import { create } from "zustand";
import type { ThreadPage } from "@/backend/types";

interface LeavingState {
  /** One entry per deletion under way: the conversations it takes off the lists. */
  batches: readonly (readonly string[])[];
}

export const useLeaving = create<LeavingState>()(() => ({ batches: [] }));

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
