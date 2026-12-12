import { type IconProps, ICONS } from "@uwusuite/design";
import { backend } from "@/backend/backend";
import { playNyu } from "@/components/nyu/cameo";
import { i18n } from "@/i18n";
import { leaveThread, queryKeys, trashMail, trashThreads } from "@/lib/queries";
import { WORKSPACES } from "@/lib/workspaces";
import { useLeaving } from "@/state/leaving";
import { layoutChoice, useSettings } from "@/state/settings";
import { announceMove, runLastUndo } from "@/state/undo";
import { useUi } from "@/state/ui";
import type { QueryClient } from "@tanstack/react-query";
import type { ThreadDetail } from "@/backend/types";
import { startNewContact } from "../contacts/state";
import { markAllRead, viewScope } from "../mail/markAllRead";
import { requestMove } from "../mail/selection";
import { requestSnooze } from "../mail/snooze";
import { SEARCH_INPUT_ID } from "../mail/MailSearch";
import { switchWorkspace, WORKSPACE_ICONS, WORKSPACE_KEYS, workspaceName } from "../workspaces/workspaces";
import { MAIL } from "@/components/ui/MailIcon";

export interface Command {
  id: string;
  title: string;
  icon: IconProps["icon"];
  keys?: string[];
  run: () => void | Promise<void>;
  /** Only offered while a thread is open. */
  needsThread?: boolean;
}

function currentThread(client: QueryClient): ThreadDetail | undefined {
  const { selectedThreadId } = useUi.getState();
  if (!selectedThreadId) return undefined;
  const { conversations } = useSettings.getState();
  return client.getQueryData<ThreadDetail>([...queryKeys.thread, selectedThreadId, conversations]);
}

async function afterChange(client: QueryClient) {
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.threads }),
    client.invalidateQueries({ queryKey: queryKeys.thread }),
    client.invalidateQueries({ queryKey: queryKeys.folders }),
  ]);
}

/** App commands shared by the shortcuts and the command palette. */
export function buildCommands(
  client: QueryClient,
  t: (key: string, options?: Record<string, unknown>) => string,
  { calendar = false, contacts = false }: { calendar?: boolean; contacts?: boolean } = {},
): Command[] {
  const ui = useUi.getState();
  const settings = useSettings.getState();

  const withThread = (fn: (thread: ThreadDetail) => void | Promise<void>) => () => {
    const thread = currentThread(client);
    if (thread) return fn(thread);
  };
  const latest = (thread: ThreadDetail) => thread.messages[thread.messages.length - 1]!;
  const ids = (thread: ThreadDetail) => thread.messages.map((m) => m.id);
  // In the trash this deletes for good, after Nyu asked.
  const trashOpen = withThread(async (thread) => {
    await trashMail(client, thread.thread.id, thread.messages, () => leaveThread(thread.thread.id));
  });

  return [
    {
      id: "compose",
      title: t("shortcuts.compose"),
      icon: MAIL.compose,
      keys: ["c"],
      run: () => ui.openCompose({ mode: "new" }),
    },
    {
      id: "search",
      title: t("shortcuts.search"),
      icon: MAIL.search,
      keys: ["/"],
      run: () => document.getElementById(SEARCH_INPUT_ID)?.focus(),
    },
    {
      id: "reply",
      title: t("shortcuts.reply"),
      icon: MAIL.reply,
      keys: ["r"],
      needsThread: true,
      run: withThread((thread) => ui.openCompose({ mode: "reply", source: latest(thread) })),
    },
    {
      id: "replyAll",
      title: t("shortcuts.replyAll"),
      icon: MAIL.replyAll,
      keys: ["a"],
      needsThread: true,
      run: withThread((thread) => ui.openCompose({ mode: "replyAll", source: latest(thread) })),
    },
    {
      id: "forward",
      title: t("shortcuts.forward"),
      icon: MAIL.forward,
      keys: ["f"],
      needsThread: true,
      run: withThread((thread) => ui.openCompose({ mode: "forward", source: latest(thread) })),
    },
    {
      id: "archive",
      title: t("shortcuts.archive"),
      icon: MAIL.archive,
      keys: ["e"],
      needsThread: true,
      run: withThread(async (thread) => {
        leaveThread(thread.thread.id);
        announceMove(await backend().archive(ids(thread)), t("toast.archived"), () => afterChange(client));
        playNyu("archived");
        await afterChange(client);
      }),
    },
    {
      id: "trash",
      title: t("shortcuts.trash"),
      icon: MAIL.trash,
      keys: ["#", "Delete"],
      needsThread: true,
      // The ticked conversations go together, open or not; with none ticked, the open one goes.
      run: () => {
        const { checkedThreadIds } = useUi.getState();
        if (checkedThreadIds.length === 0) return trashOpen();
        const threadIds = [...checkedThreadIds];
        const { conversations } = useSettings.getState();
        void trashThreads(client, threadIds, async () => {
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
        });
      },
    },
    {
      id: "move",
      title: t("shortcuts.move"),
      icon: MAIL.folder,
      keys: ["v"],
      needsThread: true,
      run: withThread((thread) => requestMove(thread.messages, () => ui.selectThread(null))),
    },
    {
      id: "snooze",
      title: t("shortcuts.snooze"),
      icon: MAIL.bell,
      keys: ["b"],
      needsThread: true,
      run: withThread((thread) => requestSnooze(thread.messages, () => ui.selectThread(null))),
    },
    {
      id: "label",
      title: t("shortcuts.label"),
      icon: MAIL.tag,
      keys: ["l"],
      needsThread: true,
      // The ticked conversations, else the open one.
      run: () => {
        const { checkedThreadIds, selectedThreadId, openLabeling } = useUi.getState();
        const threadIds = checkedThreadIds.length > 0 ? checkedThreadIds : selectedThreadId ? [selectedThreadId] : [];
        openLabeling({ threadIds });
      },
    },
    {
      id: "spam",
      title: t("shortcuts.spam"),
      icon: MAIL.junk,
      keys: ["!"],
      needsThread: true,
      run: withThread(async (thread) => {
        leaveThread(thread.thread.id);
        announceMove(await backend().markSpam(ids(thread), true), t("toast.markedSpam"), () => afterChange(client));
        await afterChange(client);
      }),
    },
    {
      id: "select",
      title: t("shortcuts.select"),
      icon: ICONS.select,
      keys: ["x"],
      needsThread: true,
      run: () => {
        const { selectedThreadId, checkedThreadIds, setCheckedThreadIds } = useUi.getState();
        if (!selectedThreadId) return;
        setCheckedThreadIds(
          checkedThreadIds.includes(selectedThreadId)
            ? checkedThreadIds.filter((id) => id !== selectedThreadId)
            : [...checkedThreadIds, selectedThreadId],
        );
      },
    },
    {
      id: "selectAll",
      title: t("shortcuts.selectAll"),
      icon: ICONS.selectAll,
      // The shell only takes Ctrl+A where no text is meant; see MailShell.
      keys: ["mod+a"],
      run: () => useUi.getState().checkAllVisible(),
    },
    {
      id: "undo",
      title: t("shortcuts.undo"),
      icon: MAIL.undo,
      keys: ["z"],
      run: () => {
        // A deletion on its way already took its row: "z" must not take back an older move instead.
        if (useLeaving.getState().batches.length === 0) runLastUndo();
      },
    },
    {
      id: "flag",
      title: t("shortcuts.flag"),
      icon: MAIL.flag,
      keys: ["s"],
      needsThread: true,
      run: withThread(async (thread) => {
        await backend().setFlags(ids(thread), { flagged: !thread.thread.flagged });
        await afterChange(client);
      }),
    },
    {
      id: "unread",
      title: t("shortcuts.unread"),
      icon: MAIL.unread,
      keys: ["u"],
      needsThread: true,
      run: withThread(async (thread) => {
        await backend().setFlags([latest(thread).id], { seen: false });
        ui.selectThread(null);
        await afterChange(client);
      }),
    },
    {
      id: "markAllRead",
      title: t("shortcuts.markAllRead"),
      icon: MAIL.check,
      keys: ["shift+i"],
      run: () => markAllRead(client, viewScope(client, useUi.getState().view)),
    },
    {
      id: "inbox",
      // With workspaces on, the inbox only holds the open workspace's mail.
      title: settings.workspaces ? t("shortcuts.goInbox") : t("nav.unified"),
      icon: settings.workspaces ? MAIL.inbox : ICONS.allMailboxes,
      keys: ["g i"],
      run: () => ui.setView({ kind: "unified", role: "inbox" }),
    },
    {
      id: "goSent",
      title: t("shortcuts.goSent"),
      icon: MAIL.plane,
      keys: ["g s"],
      run: () => ui.setView({ kind: "unified", role: "sent" }),
    },
    {
      id: "goDrafts",
      title: t("shortcuts.goDrafts"),
      icon: MAIL.doc,
      keys: ["g d"],
      run: () => ui.setView({ kind: "unified", role: "drafts" }),
    },
    {
      id: "goFlagged",
      title: t("shortcuts.goFlagged"),
      icon: MAIL.flag,
      keys: ["g f"],
      run: () => ui.setView({ kind: "unified", role: "flagged" }),
    },
    ...(calendar
      ? [
          {
            id: "goCalendar",
            title: t("shortcuts.goCalendar"),
            icon: MAIL.calendar,
            keys: ["g c"],
            run: () => ui.setSection("calendar"),
          },
          {
            id: "newEvent",
            title: t("calendar.newEvent"),
            icon: ICONS.addEvent,
            run: async () => {
              ui.setSection("calendar");
              // The calendar loads on first use.
              const { startNewEvent } = await import("../calendar/CalendarSidebar");
              startNewEvent();
            },
          },
        ]
      : []),
    ...(settings.workspaces
      ? WORKSPACES.map((workspace): Command => ({
          id: `workspace-${workspace}`,
          title: t("workspace.switchTo", { name: workspaceName(workspace, settings.workspaceNames, t) }),
          icon: WORKSPACE_ICONS[workspace],
          keys: [WORKSPACE_KEYS[workspace]],
          run: () => switchWorkspace(workspace),
        }))
      : []),
    ...(contacts
      ? [
          {
            id: "goContacts",
            title: t("shortcuts.goContacts"),
            icon: MAIL.book,
            // "g p" is the private workspace here.
            keys: ["g k"],
            run: () => ui.setSection("contacts"),
          },
          {
            id: "newContact",
            title: t("contacts.newContact"),
            icon: ICONS.addContact,
            run: () => {
              ui.setSection("contacts");
              startNewContact();
            },
          },
        ]
      : []),
    // A phone has no Simple or Pro.
    ...(layoutChoice
      ? [
          {
            id: "layout",
            title: `${t("settings.layout")}: ${i18n.t(`layout.${settings.layout === "pro" ? "simple" : "pro"}.name`)}`,
            icon: ICONS.layout,
            run: () => settings.update({ layout: settings.layout === "pro" ? "simple" : "pro" }),
          },
        ]
      : []),
    {
      id: "tone",
      title: `${t("settings.tone")}: ${i18n.t(`tone.${settings.tone === "playful" ? "neutral" : "playful"}.name`)}`,
      icon: ICONS.nyu,
      run: () => settings.update({ tone: settings.tone === "playful" ? "neutral" : "playful" }),
    },
    {
      id: "theme",
      title: `${t("settings.theme")}: ${i18n.t(document.documentElement.dataset.theme === "dark" ? "theme.light" : "theme.dark")}`,
      icon: document.documentElement.dataset.theme === "dark" ? ICONS.lightTheme : ICONS.darkTheme,
      run: () => settings.update({ theme: document.documentElement.dataset.theme === "dark" ? "light" : "dark" }),
    },
    { id: "settings", title: t("nav.settings"), icon: MAIL.gear, keys: ["mod+,"], run: () => ui.openSettings() },
    {
      id: "shortcuts",
      title: t("settings.shortcuts"),
      icon: ICONS.keyboard,
      keys: ["?"],
      run: () => ui.setShortcutsOpen(true),
    },
  ];
}
