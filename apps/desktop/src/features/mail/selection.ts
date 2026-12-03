import { useQueryClient } from "@tanstack/react-query";
import { backend } from "@/backend/backend";
import type { Message } from "@/backend/types";
import { translate } from "@/i18n";
import { queryKeys, trashThreads, useMessageActions } from "@/lib/queries";
import { useSettings } from "@/state/settings";
import { toast } from "@/state/toasts";
import { moveBack, rememberUndo } from "@/state/undo";
import { useUi } from "@/state/ui";
import { requestSnooze, useSnooze } from "./snooze";

const ids = (messages: Message[]) => messages.map((message) => message.id);

/** Opens "Move to…" for these messages; `onMoved` runs once they moved. */
export function requestMove(messages: Message[], onMoved?: () => void) {
  if (messages.length === 0) return;
  useUi.getState().openMove({
    messageIds: ids(messages),
    accountIds: [...new Set(messages.map((message) => message.accountId))],
    onMoved,
  });
}

/** Blocks an address or @domain, on the account's UwUMail server where there is one, and puts these messages into junk, with undo. */
export async function blockSender(entry: string, accountId: string, messageIds: string[], refresh: () => unknown) {
  try {
    const blocked = await backend().blockSender(entry, accountId);
    const moved = await backend().markSpam(messageIds, true);
    const undo = () => {
      void backend()
        .unblockSender(blocked)
        .then(() => moveBack(moved))
        .then(() => toast(translate("toast.unblocked", { entry: blocked.entry })))
        .catch((error: unknown) => toast(error instanceof Error ? error.message : String(error), "error"))
        .finally(() => void refresh());
    };
    rememberUndo(undo);
    const text = blocked.serverId ? "toast.blockedOnServer" : "toast.blocked";
    toast(translate(text, { entry: blocked.entry }), "success", undefined, {
      duration: 8000,
      action: { label: translate("toast.undo"), run: undo },
    });
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    await refresh();
  }
}

/** Actions on several conversations of the list at once. */
export function useSelectionActions() {
  const client = useQueryClient();
  const actions = useMessageActions();
  const conversations = useSettings((s) => s.conversations);
  const snoozing = useSnooze();

  const messagesOf = async (threadIds: string[]) => {
    const details = await Promise.all(
      threadIds.map((id) =>
        client.fetchQuery({
          queryKey: [...queryKeys.thread, id, conversations],
          queryFn: () => backend().getThread(id, conversations),
          staleTime: 30_000,
        }),
      ),
    );
    return details.flatMap((detail) => detail.messages);
  };

  /**
   * Runs one action on conversations. When their mail can't be looked up, the person is told and
   * nothing else happens. Resolves whether it all went, so the caller keeps the ticks when it didn't.
   */
  const attempt = async (job: () => Promise<unknown>) => {
    try {
      return (await job()) !== false;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    }
  };

  return {
    messagesOf,
    archive: (threadIds: string[]) => attempt(async () => actions.archive(ids(await messagesOf(threadIds)))),
    trash: (threadIds: string[]) => trashThreads(client, threadIds, () => messagesOf(threadIds)),
    spam: (threadIds: string[], spam: boolean) =>
      attempt(async () => actions.spam(ids(await messagesOf(threadIds)), spam)),
    read: (threadIds: string[], seen: boolean) =>
      attempt(async () => actions.setFlags(ids(await messagesOf(threadIds)), { seen })),
    flag: (threadIds: string[], flagged: boolean) =>
      attempt(async () => actions.setFlags(ids(await messagesOf(threadIds)), { flagged })),
    move: (threadIds: string[], onMoved?: () => void) =>
      attempt(async () => requestMove(await messagesOf(threadIds), onMoved)),
    snooze: (threadIds: string[], onSnoozed?: () => void) =>
      attempt(async () => requestSnooze(await messagesOf(threadIds), onSnoozed)),
    unsnooze: (threadIds: string[]) => attempt(async () => snoozing.unsnooze(await messagesOf(threadIds), threadIds)),
  };
}
