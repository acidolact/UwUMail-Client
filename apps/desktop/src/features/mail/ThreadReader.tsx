import clsx from "clsx";
import { Button, EmptyState, IconButton, ICONS } from "@uwusuite/design";
import { MAIL } from "@/components/ui/MailIcon";
import { useEffect, useMemo, useState } from "react";
import type { Message } from "@/backend/types";
import { NyuScene } from "@/components/nyu/scenes";
import { useT } from "@/i18n";
import { closeThread, inTrash, useAccounts, useFolders, useMessageActions, useThread } from "@/lib/queries";
import { isReadOnly } from "@/state/sharedMailboxes";
import { useUi } from "@/state/ui";
import { ThreadAssistButton, ThreadSummary } from "../assist/ReaderAssist";
import { AssistForAccount } from "../assist/useAssist";
import { MessageView } from "./MessageView";
import { requestMove } from "./selection";
import { requestSnooze, someSnoozed, useSnooze } from "./snooze";
import { useVerificationCodes } from "../verification/useVerificationCodes";
import { ReaderCodeHint } from "../verification/VerificationCodeBar";
import { useNyuOnOpen } from "./nyuOnOpen";

/** Apple Mail groups toolbar icons into flat pill capsules. */
const capsule = "flex items-center gap-0.5 rounded-full bg-canvas px-1 py-0.5";

interface ThreadReaderProps {
  variant: "simple" | "pro";
  className?: string;
}

/** Messages that start expanded: the newest one plus every unread one. */
function initiallyExpanded(messages: Message[]) {
  const ids = new Set(messages.filter((m) => !m.flags.seen).map((m) => m.id));
  const last = messages[messages.length - 1];
  if (last) ids.add(last.id);
  return ids;
}

export function ThreadReader({ variant, className }: ThreadReaderProps) {
  const { t } = useT();
  const threadId = useUi((s) => s.selectedThreadId);
  const selectThread = useUi((s) => s.selectThread);
  const openCompose = useUi((s) => s.openCompose);
  const { data, isPending, isError, refetch, isRefetching } = useThread(threadId);
  const { data: accounts = [] } = useAccounts();
  const { data: folders = [] } = useFolders();
  const actions = useMessageActions();
  const { unsnooze } = useSnooze();
  const messages = data?.messages;
  const codes = useVerificationCodes();
  const loadedThreadId = data?.thread.id;
  useNyuOnOpen(data);

  // Snapshot per thread: marking messages as read must not collapse them again.
  const initial = useMemo(
    () => (messages ? initiallyExpanded(messages) : new Set<string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loadedThreadId],
  );
  const [opened, setOpened] = useState<{ threadId: string; ids: Set<string> } | null>(null);
  const expanded = opened && opened.threadId === loadedThreadId ? opened.ids : initial;
  const expand = (ids: string[]) => {
    if (loadedThreadId) setOpened({ threadId: loadedThreadId, ids: new Set([...expanded, ...ids]) });
  };

  useEffect(() => {
    if (!messages) return;
    // A read-only shared mailbox keeps its own read state.
    const unseen = messages.filter((m) => !m.flags.seen && !isReadOnly(accounts, m.accountId)).map((m) => m.id);
    if (unseen.length > 0) void actions.setFlags(unseen, { seen: true });
    // Only when a different thread finished loading, not on every refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedThreadId]);

  if (!threadId) {
    return (
      <section className={clsx("flex h-full items-center justify-center bg-canvas", className)}>
        <div className="t-empty text-faint">
          <p>{t("reader.empty.title")}</p>
        </div>
      </section>
    );
  }

  if (isError && !data) {
    return (
      <section className={clsx("flex h-full items-center justify-center bg-canvas", className)}>
        <EmptyState
          art={<NyuScene name="loadError" />}
          compact={variant === "pro"}
          title={t("reader.error.title")}
          body={t("reader.error.body")}
          className="t-empty"
          action={
            <Button icon={MAIL.refresh} busy={isRefetching} onClick={() => void refetch()}>
              {t("reader.error.retry")}
            </Button>
          }
        />
      </section>
    );
  }

  if (isPending || !data) {
    return (
      <section className={clsx("t-ui flex h-full items-center justify-center bg-canvas text-muted", className)}>
        {t("reader.loading")}
      </section>
    );
  }

  const all = data.messages;
  const latest = all[all.length - 1]!;
  const ids = all.map((m) => m.id);
  const flagged = data.thread.flagged;
  const hiddenCount = all.filter((m) => !expanded.has(m.id)).length;
  const inJunk = all.every((m) => folders.find((f) => f.id === m.folderId)?.role === "junk");
  const trashed = inTrash(all, folders);
  const readOnly = isReadOnly(accounts, latest.accountId);
  const snoozed = someSnoozed(all, folders);
  const code = codes.find((each) => each.threadId === data.thread.id || ids.includes(each.emailId));

  return (
    <section
      data-reader
      className={clsx("flex h-full min-w-0 flex-col bg-surface", className)}
      aria-label={data.thread.subject}
    >
      <header className="reader-toolbar flex flex-wrap items-center gap-2 border-b border-hairline bg-surface px-3 py-2">
        {variant === "simple" && (
          <IconButton icon={MAIL.chevL} label={t("reader.back")} onClick={() => selectThread(null)} className="mr-1" />
        )}
        <div role="group" className={capsule}>
          <IconButton
            icon={MAIL.reply}
            label={t("reader.reply")}
            onClick={() => openCompose({ mode: "reply", source: latest })}
          />
          <IconButton
            icon={MAIL.replyAll}
            label={t("reader.replyAll")}
            onClick={() => openCompose({ mode: "replyAll", source: latest })}
          />
          <IconButton
            icon={MAIL.forward}
            label={t("reader.forward")}
            onClick={() => openCompose({ mode: "forward", source: latest })}
          />
        </div>
        {!readOnly && (
          <>
            <div role="group" className={capsule}>
              <IconButton
                icon={MAIL.archive}
                label={t("reader.archive")}
                onClick={() => void actions.archive(ids).then(() => selectThread(null))}
              />
              <IconButton
                icon={trashed ? MAIL.junk : MAIL.trash}
                label={trashed ? t("reader.deleteForever") : t("reader.trash")}
                onClick={() => void actions.trash(data.thread.id, all, () => closeThread(data.thread.id))}
              />
              <IconButton
                icon={MAIL.folder}
                label={t("reader.move")}
                onClick={() => requestMove(all, () => selectThread(null))}
              />
            </div>
            <div role="group" className={capsule}>
              <IconButton
                icon={MAIL.bell}
                label={t("snooze.action")}
                onClick={() => requestSnooze(all, () => selectThread(null))}
              />
              {snoozed && (
                <IconButton
                  icon={MAIL.inbox}
                  label={t("snooze.unsnooze")}
                  onClick={() => void unsnooze(all, [data.thread.id]).then(() => selectThread(null))}
                />
              )}
              <IconButton
                icon={inJunk ? ICONS.notSpam : MAIL.junk}
                label={inJunk ? t("reader.notSpam") : t("reader.spam")}
                onClick={() => void actions.spam(ids, !inJunk).then(() => selectThread(null))}
              />
              <IconButton
                icon={MAIL.flag}
                label={flagged ? t("reader.unflag") : t("reader.flag")}
                active={flagged}
                onClick={() => void actions.setFlags(flagged ? ids : [latest.id], { flagged: !flagged })}
              />
              <IconButton
                icon={MAIL.unread}
                label={t("reader.markUnread")}
                onClick={() => void actions.setFlags([latest.id], { seen: false }).then(() => selectThread(null))}
              />
            </div>
          </>
        )}
        <AssistForAccount accountId={latest.accountId}>
          <ThreadAssistButton
            threadId={latest.threadId}
            messages={all}
            own
            mine={new Set(accounts.map((account) => account.email.toLowerCase()))}
          />
        </AssistForAccount>
      </header>

      <div data-reader-scroll className="min-h-0 flex-1 overflow-y-auto bg-surface">
        {/* The mail fills the pane; only very wide windows get a cap, so lines stay readable. */}
        <div
          key={data.thread.id}
          className={clsx(
            "mac-fade-in mx-auto flex w-full max-w-[1400px] flex-col",
            variant === "pro" ? "pb-4" : "pb-3",
          )}
        >
          <h2 className="t-display selectable px-6 pt-5 pb-3 phone:px-4">
            {data.thread.subject || t("reader.noSubject")}
          </h2>
          <div className="mx-6 flex flex-col gap-3 empty:hidden phone:mx-4">
            {code && <ReaderCodeHint code={code} />}
            <AssistForAccount accountId={latest.accountId}>
              <ThreadSummary threadId={latest.threadId} count={all.length} />
            </AssistForAccount>
          </div>
          {hiddenCount > 1 && (
            <button
              type="button"
              onClick={() => expand(ids)}
              className="t-secondary t-w-600 t-nums mx-6 mb-2 self-start rounded-full bg-pink-tint px-3 py-1 text-pink-ink hover:bg-pink-tint-strong"
            >
              {t("reader.earlier", { count: hiddenCount })}
            </button>
          )}
          {all.map((message) => (
            <MessageView
              key={message.id}
              message={message}
              accounts={accounts}
              collapsed={!expanded.has(message.id)}
              onExpand={() => expand([message.id])}
              onTrash={
                readOnly ? undefined : () => void actions.trash(data.thread.id, all, () => closeThread(data.thread.id))
              }
            />
          ))}
        </div>
      </div>
    </section>
  );
}
