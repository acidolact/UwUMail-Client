import { useEffect, useState } from "react";
import type { ThreadSummary } from "@/backend/types";
import { useHiddenThreads } from "@/state/leaving";

/** How long a deleted row stays on the screen to play its exit: a little longer than `mac-row-out` (220 ms) in mac-motion.css. */
export const ROW_EXIT_MS = 260;

/** A row that just left the list and the place it had in the list before. */
export interface Ghost {
  thread: ThreadSummary;
  index: number;
}

/** The rows with the ghosts put back at their old places. A row that is in the list again is not doubled. */
export function withGhosts(rows: ThreadSummary[], ghosts: readonly Ghost[]): ThreadSummary[] {
  const list = [...rows];
  for (const ghost of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (list.some((row) => row.id === ghost.thread.id)) continue;
    list.splice(Math.min(ghost.index, list.length), 0, ghost.thread);
  }
  return list;
}

/**
 * Keeps the rows of conversations that are being deleted on the screen for the length of their exit
 * animation. Rows that left for another reason (another view, a refresh) go at once.
 * `leaving` holds the ids of the rows that are on their way out.
 */
export function useLeavingRows(rows: ThreadSummary[]): { rows: ThreadSummary[]; leaving: ReadonlySet<string> } {
  const hidden = useHiddenThreads();
  const key = rows.map((row) => row.id).join("|");
  const [seen, setSeen] = useState({ key, rows });
  const [ghosts, setGhosts] = useState<Ghost[]>([]);

  // The list changed: whatever left because it is being deleted becomes a ghost.
  if (seen.key !== key) {
    const now = new Set(rows.map((row) => row.id));
    const gone = seen.rows.flatMap((thread, index) =>
      !now.has(thread.id) && hidden.has(thread.id) ? [{ thread, index }] : [],
    );
    setSeen({ key, rows });
    if (gone.length > 0) setGhosts((before) => [...before, ...gone]);
  }

  useEffect(() => {
    if (ghosts.length === 0) return;
    const timer = setTimeout(() => setGhosts([]), ROW_EXIT_MS);
    return () => clearTimeout(timer);
  }, [ghosts]);

  return { rows: withGhosts(rows, ghosts), leaving: new Set(ghosts.map((ghost) => ghost.thread.id)) };
}
