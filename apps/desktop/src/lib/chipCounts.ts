import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { backend } from "@/backend/backend";
import { CHIP_COUNT_LABELS, type ChipQuery, type LabelRef, type ListFilter, type MailboxView } from "@/backend/types";
import { labelRef, type LabelEntry } from "@/lib/labelFilter";
import { queryKeys, useListScope } from "@/lib/queries";
import { useSettings } from "@/state/settings";

/** The numbers of the chips above a list. */
export interface ChipNumbers {
  /** Per list filter; undefined while there is nothing to show: not counted yet, or counting failed. */
  filters: Record<ListFilter, number> | undefined;
  /** Per label chip, by `chipLabelKey`; a label that is missing isn't counted yet. */
  labels: Record<string, number>;
  /** Counting failed: every chip shows, without a number. */
  failed: boolean;
}

/**
 * How long counting again waits. One action sets off several reloads of the lists in a row; only
 * the last of them counts, and the list itself is asked for first.
 */
export const CHIP_RECOUNT_DELAY = 100;

/** A label chip's name in `ChipNumbers.labels`. */
export function chipLabelKey(entry: LabelEntry): string {
  return `${entry.scope}:${entry.label.id}`;
}

/** Whether a chip shows. `keep` holds for "All" and the picked chip, which never hide. */
export function chipShows(numbers: ChipNumbers, count: number | undefined, keep: boolean): boolean {
  return keep || numbers.failed || (count ?? 0) > 0;
}

interface LabelChip {
  key: string;
  ref: LabelRef;
}

type Counted = Pick<ChipNumbers, "filters" | "labels">;

/**
 * Every label gets its number: what one call can't take is asked for in further calls, one by one.
 * Once `signal` says that nobody waits for the numbers any more, no further call goes out.
 */
async function countChips(query: Omit<ChipQuery, "labels">, chips: LabelChip[], signal?: AbortSignal) {
  const labels: Record<string, number> = {};
  let start = 0;
  for (;;) {
    signal?.throwIfAborted();
    const part = chips.slice(start, start + CHIP_COUNT_LABELS);
    const counts = await backend().chipCounts({ ...query, labels: part.map((chip) => chip.ref) });
    part.forEach((chip, index) => {
      labels[chip.key] = counts.labels[index] ?? 0;
    });
    start += CHIP_COUNT_LABELS;
    if (start >= chips.length) {
      const { all, unread, flagged, attachments } = counts;
      return { filters: { all, unread, flagged, attachments }, labels };
    }
  }
}

/** What a view's own query has said: numbers, a failure, or nothing yet. */
interface Answer {
  data: Counted | undefined;
  failed: boolean;
}

/**
 * How many rows of the whole view each chip stands for, with the mailboxes and extra folders of its
 * list. The picked filter and label and the search don't change the numbers.
 */
export function useChipCounts(view: MailboxView, entries: readonly LabelEntry[] = []): ChipNumbers {
  const conversations = useSettings((s) => s.conversations);
  const { accountIds, includeFolderIds } = useListScope(view);
  const chips = entries.map((entry) => ({ key: chipLabelKey(entry), ref: labelRef(entry) }));
  const query = useQuery({
    // Below the lists' key: the numbers load again whenever the lists do.
    queryKey: [...queryKeys.threads, "chipCounts", view, conversations, accountIds, includeFolderIds, chips],
    queryFn: async (context) => {
      const again = context.client.getQueryData(context.queryKey) !== undefined;
      // TanStack Query only drops a count nobody waits for when its signal was read. A first count
      // in a single call isn't dropped: its answer is worth keeping.
      const signal = again || chips.length > CHIP_COUNT_LABELS ? context.signal : undefined;
      if (again) await new Promise((resolve) => setTimeout(resolve, CHIP_RECOUNT_DELAY));
      const scope = { view, conversations, accountIds: accountIds ?? undefined, includeFolderIds };
      return countChips(scope, chips, signal);
    },
    enabled: accountIds !== null,
  });
  // The row keeps its look until its view has an answer of its own: numbers, or a failure, which
  // outweighs older numbers. A retry without numbers of its own therefore stays failed.
  const [kept, setKept] = useState<Answer>({ data: undefined, failed: false });
  const answered = query.isError || query.data !== undefined;
  const answer = answered ? { data: query.data, failed: query.isError } : kept;
  if (answer.data !== kept.data || answer.failed !== kept.failed) setKept(answer);
  const data = answer.failed ? undefined : answer.data;
  return { filters: data?.filters, labels: data?.labels ?? {}, failed: answer.failed };
}
