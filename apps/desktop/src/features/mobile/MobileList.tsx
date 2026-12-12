import clsx from "clsx";
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  ICONS,
  NavButton,
  Pill,
  Screen,
  ShellPortal,
  type MobilePlatform,
} from "@uwusuite/design";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { isTauri } from "@/backend/backend";
import { searchServer } from "@/backend/mobile";
import type { ListFilter, ThreadSummary } from "@/backend/types";
import type { SceneName } from "@/components/nyu/scenes";
import { NyuScene } from "@/components/nyu/scenes";
import { useT } from "@/i18n";
import { useBackLayer } from "@/lib/backStack";
import { chipShows, useChipCounts } from "@/lib/chipCounts";
import {
  flattenThreads,
  useAccounts,
  useFolders,
  useMessageActions,
  useThreadActions as useCardActions,
  useThreads,
  useListScope,
  useVisibleAccounts,
} from "@/lib/queries";
import { canEmpty, useFolderEdit } from "@/state/folderEdit";
import { goneSoFar, useStillThere, type Deletions } from "@/state/leaving";
import { useLayout, useSettings } from "@/state/settings";
import { toast } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { ThreadRow } from "../mail/ThreadRow";
import { useViewInfo } from "../mail/view";
import { openDraftThread } from "../compose/openDraft";
import { useSelectionActions } from "../mail/selection";
import { useSnoozedRows } from "../mail/snooze";
import { useWorkspaceName } from "../workspaces/workspaces";
import { VerificationCodeBar } from "../verification/VerificationCodeBar";
import { useVerificationCodes } from "../verification/useVerificationCodes";
import { codeFor } from "../verification/format";
import { useBackupSearch, useBackupsFor } from "../backups/BackupSearch";
import { SwipeRow } from "./SwipeRow";
import { useThreadActions } from "./threadActions";
import { MAIL } from "@/components/ui/MailIcon";

const FILTERS: ListFilter[] = ["all", "unread", "flagged", "attachments"];

const EMPTY_SCENES = {
  noAccount: "noAccount",
  workspace: "noAccount",
  offline: "offline",
  search: "search",
  inbox: "inbox",
  other: "emptyFolder",
} as const satisfies Record<string, SceneName>;

/**
 * A mailbox on a phone, pushed over the mailbox overview: one column of mail with filters, swipes
 * and pull to refresh. The search sits in the shell (iPhone: beside the tab bar) or comes in as
 * `searchBar` (Android: at the top, instead of the app bar).
 */
export function MobileList({
  platform,
  onBack,
  leading,
  searchBar,
  onSelectingChange,
}: {
  platform: MobilePlatform;
  onBack: () => void;
  leading?: ReactNode;
  searchBar?: ReactNode;
  /** Told when mails get selected and when no longer: their bar stands at the foot of the shell. */
  onSelectingChange?: (selecting: boolean) => void;
}) {
  const { t } = useT();
  const view = useUi((s) => s.view);
  const filter = useUi((s) => s.filter);
  const search = useUi((s) => s.search);
  const { setFilter, selectThread, setVisibleThreadIds, setAddAccountOpen, openCompose, openSettings } =
    useUi.getState();
  const layout = useLayout();
  const density = useSettings((s) => s.listDensity);
  const swipeRight = useSettings((s) => s.swipeRight);
  const swipeLeft = useSettings((s) => s.swipeLeft);
  const activeWorkspace = useSettings((s) => s.activeWorkspace);
  const workspaceName = useWorkspaceName();
  const info = useViewInfo(view);
  const snoozedRows = useSnoozedRows(view);
  const { data: accounts = [] } = useAccounts();
  const { data: folders = [] } = useFolders();
  const emptiable = view.kind === "folder" ? folders.find((f) => f.id === view.folderId && canEmpty(f)) : undefined;
  const backupsFor = useBackupsFor(emptiable);
  const { accounts: shown, loaded: accountsLoaded } = useVisibleAccounts();
  const { accountIds, includeFolderIds } = useListScope(view);
  const { refresh } = useMessageActions();
  const threadActions = useThreadActions();
  const selectionActions = useSelectionActions();
  // The card's own quick actions only show on hover, so they stay out of the way on touch.
  const cardActions = useCardActions();
  // A selection belongs to one folder, filter, search and workspace; switching ends it.
  const [selection, setSelection] = useState<{ key: string; ids: Set<string> }>({ key: "", ids: new Set() });
  // Results from the server search, for the folder, filter and search they were made for, and which
  // deletions had gone through when they were asked for.
  const [server, setServer] = useState<{ key: string; threads: ThreadSummary[]; before: Deletions } | null>(null);
  const [searchingServer, setSearchingServer] = useState(false);
  const conversations = useSettings((s) => s.conversations);
  const codes = useVerificationCodes();
  const end = useRef<HTMLLIElement>(null);

  const query = useThreads(view, filter, search);
  // Comes after the list's query, so the list is asked for before the chips are counted.
  const chips = useChipCounts(view);
  // "All" and the picked filter always show, the others only with mail behind them.
  const filterChips = FILTERS.filter((item) =>
    chipShows(chips, chips.filters?.[item], item === "all" || item === filter),
  );
  // The next page loads as the end of the list comes near.
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    const node = end.current;
    if (!node || !hasNextPage || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (seen.some((each) => each.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const local = flattenThreads(query.data?.pages);
  // Rows of the view that was shown before stay up while the new one loads: dimmed and out of reach.
  const stale = query.isPlaceholderData;
  // A refresh that failed with the list on screen: the rows stay and the person is told.
  const refreshFailed = query.isRefetchError && !query.isFetchNextPageError;
  useEffect(() => {
    if (refreshFailed) toast(t("list.error.refresh"), "error");
  }, [refreshFailed, query.errorUpdatedAt, t]);
  const searchKey = JSON.stringify([view, filter, search, conversations, accountIds, includeFolderIds]);
  // Unlike the local rows these are kept here, so what is being or has been deleted is left out here.
  const fromServer = useStillThere(server?.key === searchKey ? server : null);
  // Server matches join the local ones in the same list, newest first.
  const threads = fromServer
    ? [...new Map([...local, ...fromServer].map((thread) => [thread.id, thread])).values()].sort((a, b) =>
        b.lastDate.localeCompare(a.lastDate),
      )
    : local;

  const askServer = async () => {
    setSearchingServer(true);
    // The answer may still hold what gets deleted from here on.
    const before = goneSoFar();
    try {
      const page = await searchServer({
        view,
        filter,
        search,
        conversations,
        accountIds: accountIds ?? undefined,
        includeFolderIds,
        limit: 200,
      });
      if (page) {
        setServer({ key: searchKey, threads: page.threads, before });
        if (page.threads.every((thread) => local.some((known) => known.id === thread.id))) {
          toast(t("mobile.serverSearch.nothingMore"), "info");
        }
      }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      toast(t("mobile.serverSearch.failed", { reason: message }), "error");
    } finally {
      setSearchingServer(false);
    }
  };
  const serverButton = search && isTauri() && !fromServer && (
    <Button icon={ICONS.server} busy={searchingServer} onClick={() => void askServer()}>
      {searchingServer ? t("mobile.serverSearch.searching") : t("mobile.serverSearch.button")}
    </Button>
  );
  const ids = threads.map((thread) => thread.id).join("|");
  useEffect(() => {
    setVisibleThreadIds(ids ? ids.split("|") : []);
  }, [ids, setVisibleThreadIds]);

  const selectionKey = JSON.stringify([view, filter, search, accountIds]);
  const selected = selection.key === selectionKey ? selection.ids : new Set<string>();
  const setSelected = (ids: Set<string>) => setSelection({ key: selectionKey, ids });

  // A selection that was left behind stays gone when its folder, filter or search comes back.
  if (selection.ids.size > 0 && selection.key !== selectionKey) setSelection({ key: "", ids: new Set() });

  const selecting = selected.size > 0;
  useBackLayer(selecting, () => setSelected(new Set()));
  // The shell takes its tab bar away while the selection bar stands in its place.
  useEffect(() => {
    onSelectingChange?.(selecting);
    return () => onSelectingChange?.(false);
  }, [selecting, onSelectingChange]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  // While a page is still to come the list stays, even with every loaded row being deleted: its end
  // has to stay on screen for that page to load.
  const noMail = threads.length === 0 && !query.hasNextPage;
  const showAccount = shown.length > 1 && view.kind === "unified";
  const empty =
    accountsLoaded && accounts.length === 0
      ? "noAccount"
      : accountsLoaded && shown.length === 0
        ? "workspace"
        : search
          ? "search"
          : shown.length > 0 && shown.every((account) => account.status.state === "offline")
            ? "offline"
            : info.isInbox && filter === "all"
              ? "inbox"
              : "other";

  const chosen = threads.filter((thread) => selected.has(thread.id));
  // The ticks of these rows go; the ones ticked meanwhile stay.
  const untick = (acted: string[]) =>
    setSelection((now) =>
      now.key === selectionKey ? { key: now.key, ids: new Set([...now.ids].filter((id) => !acted.includes(id))) } : now,
    );
  const runOnSelection = (action: "read" | "archive" | "trash" | "flag") => {
    const acted = chosen.map((thread) => thread.id);
    const done = threadActions.run(action, chosen);
    // Archiving and deleting take their rows away at once, so the ticks go with them. The others
    // keep the ticks until the action went through: after a failure the person can try again.
    if (action === "archive" || action === "trash") setSelected(new Set());
    else
      void done.then((ok) => {
        if (ok) untick(acted);
      });
  };
  const moveSelection = () => {
    const acted = chosen.map((thread) => thread.id);
    void selectionActions.move(acted, () => untick(acted));
  };

  const trailing = (
    <>
      {emptiable && (
        <NavButton
          icon={MAIL.trash}
          label={emptiable.role === "junk" ? t("folders.emptyJunk") : t("folders.emptyTrash")}
          disabled={emptiable.total === 0}
          platform={platform}
          onClick={() => useFolderEdit.getState().open({ kind: "empty", folder: emptiable })}
        />
      )}
      {backupsFor && (
        <NavButton
          icon={ICONS.restore}
          label={t("backups.open")}
          platform={platform}
          onClick={() => useBackupSearch.getState().open(backupsFor)}
        />
      )}
      {/* iPhone: writing starts top right; Android has it in the tab bar (MobileShell). */}
      {platform !== "android" && accounts.length > 0 && (
        <NavButton
          icon={MAIL.compose}
          label={t("nav.compose")}
          platform={platform}
          onClick={() => openCompose({ mode: "new" })}
        />
      )}
    </>
  );

  return (
    <Screen
      title={info.title}
      subtitle={info.subtitle}
      largeTitle
      leading={leading}
      trailing={trailing}
      onBack={onBack}
      onRefresh={refresh}
      searchBar={searchBar}
      platform={platform}
      className={clsx(
        "uwu-push-in",
        // The package paints nothing around Android's search bar, so scrolled mail would show there. This covers
        // the top padding the package leaves for it: above the filter row (z-10), below the search bar (z-22).
        platform === "android" &&
          !!searchBar &&
          "before:absolute before:inset-x-0 before:top-0 before:z-[21] before:h-[calc(var(--uwu-safe-top)+78px)] before:bg-m3-surface",
      )}
    >
      {/* Opaque, in the color of the package's page: the mail scrolls underneath. */}
      <div
        className={clsx(
          "sticky top-0 z-10 flex flex-col gap-2.5 px-3 pb-2",
          platform === "android" ? "bg-m3-surface" : "bg-canvas",
        )}
      >
        <div className="-mx-3 flex [scrollbar-width:none] gap-2 overflow-x-auto px-3 pb-0.5" role="toolbar">
          {filterChips.map((item) => (
            <Pill key={item} active={filter === item} count={chips.filters?.[item]} onClick={() => setFilter(item)}>
              {t(`filter.${item}`)}
            </Pill>
          ))}
        </div>
        <VerificationCodeBar codes={codes} className="-mx-3 px-3" />
      </div>

      <div className={clsx("pb-32", stale && "pointer-events-none opacity-50")} aria-busy={stale} inert={stale}>
        {query.isPending || (stale && noMail) ? (
          <p className="px-6 py-10 text-center text-[13px] text-muted">{t("list.loading")}</p>
        ) : query.isError && noMail ? (
          <EmptyState
            art={<NyuScene name="loadError" />}
            title={t("list.error.title")}
            body={t("list.error.body")}
            action={
              <Button icon={MAIL.refresh} busy={query.isRefetching} onClick={() => void query.refetch()}>
                {t("list.error.retry")}
              </Button>
            }
            className="min-h-full"
          />
        ) : noMail ? (
          <EmptyState
            art={<NyuScene name={EMPTY_SCENES[empty]} />}
            title={t(`list.empty.${empty}.title`, { name: workspaceName(activeWorkspace) })}
            body={t(`list.empty.${empty}.body`)}
            action={
              empty === "noAccount" ? (
                <Button variant="primary" icon={MAIL.plus} onClick={() => setAddAccountOpen(true)}>
                  {t("nav.addAccount")}
                </Button>
              ) : empty === "workspace" ? (
                <Button variant="primary" icon={MAIL.person} onClick={() => openSettings("accounts")}>
                  {t("workspace.assign")}
                </Button>
              ) : (
                serverButton
              )
            }
            className="min-h-full"
          />
        ) : (
          <ul className={clsx("flex flex-col px-2", density === "compact" ? "gap-px" : "gap-1")}>
            {threads.map((thread) => {
              const isSelected = selected.has(thread.id);
              return (
                <li key={thread.id}>
                  <SwipeRow
                    right={swipeRight}
                    left={swipeLeft}
                    unread={thread.unreadCount > 0}
                    selecting={selecting}
                    inJunk={info.isJunk}
                    onSwipe={(action) => threadActions.run(action, [thread], info.isJunk)}
                    onLongPress={() => toggle(thread.id)}
                  >
                    <div className="relative">
                      <ThreadRow
                        thread={thread}
                        variant={layout}
                        density={density}
                        showAvatar
                        selected={isSelected}
                        accounts={accounts}
                        showAccount={showAccount}
                        actions={cardActions}
                        inTrash={info.isTrash}
                        inJunk={info.isJunk}
                        snoozedUntil={snoozedRows?.get(thread.id)}
                        code={codeFor(codes, thread.id)}
                        onSelect={() =>
                          selecting
                            ? toggle(thread.id)
                            : info.isDrafts
                              ? void openDraftThread(thread.id)
                              : selectThread(thread.id)
                        }
                      />
                      {isSelected && (
                        // Covers the sender picture, wherever the card's density puts it.
                        <span
                          aria-hidden
                          className={clsx(
                            "pointer-events-none absolute grid animate-pop place-items-center rounded-full bg-pink-solid text-on-pink",
                            density === "compact"
                              ? "top-2 left-6 size-7"
                              : clsx("top-3 left-[26px]", layout === "pro" ? "size-9" : "size-10"),
                          )}
                        >
                          <Icon icon={MAIL.check} size={density === "compact" ? "sm" : "lg"} />
                        </span>
                      )}
                    </div>
                  </SwipeRow>
                </li>
              );
            })}
            <li ref={end} aria-hidden />
            {query.isFetchingNextPage && (
              <li className="py-4 text-center text-[12.5px] text-muted">{t("list.loading")}</li>
            )}
            {serverButton && !query.hasNextPage && <li className="flex justify-center px-4 py-5">{serverButton}</li>}
          </ul>
        )}
      </div>

      {selecting && (
        // Where the tab bar was, outside the scrolled page, so nothing in the list moves. Under an open mail (z-30).
        <ShellPortal>
          <div
            role="group"
            aria-label={t("mobile.selected", { count: selected.size })}
            className="absolute inset-x-0 bottom-0 z-20 flex h-[calc(var(--uwu-safe-bottom)+80px)] animate-slide-up flex-col justify-center rounded-t-2xl bg-pink-tint px-2 pb-[var(--uwu-safe-bottom)] text-pink-ink shadow-float"
          >
            <div className="flex items-center gap-1">
              <IconButton
                icon={MAIL.xmark}
                label={t("mobile.selection.clear")}
                onClick={() => setSelected(new Set())}
              />
              <p className="min-w-0 flex-1 truncate text-[15px] font-bold">
                {t("mobile.selected", { count: selected.size })}
              </p>
              {/* A search bar stands in place of the app bar, so the folder's own buttons are here. */}
              {searchBar && emptiable && (
                <IconButton
                  icon={MAIL.trash}
                  label={emptiable.role === "junk" ? t("folders.emptyJunk") : t("folders.emptyTrash")}
                  disabled={emptiable.total === 0}
                  onClick={() => useFolderEdit.getState().open({ kind: "empty", folder: emptiable })}
                />
              )}
              {searchBar && backupsFor && (
                <IconButton
                  icon={ICONS.restore}
                  label={t("backups.open")}
                  onClick={() => useBackupSearch.getState().open(backupsFor)}
                />
              )}
            </div>
            <div className="flex items-center justify-around">
              <IconButton icon={MAIL.unread} label={t("mobile.swipe.read")} onClick={() => runOnSelection("read")} />
              <IconButton icon={MAIL.flag} label={t("reader.flag")} onClick={() => runOnSelection("flag")} />
              <IconButton icon={MAIL.archive} label={t("reader.archive")} onClick={() => runOnSelection("archive")} />
              <IconButton
                icon={MAIL.trash}
                label={info.isTrash ? t("reader.deleteForever") : t("reader.trash")}
                onClick={() => runOnSelection("trash")}
              />
              <IconButton icon={MAIL.folder} label={t("reader.move")} onClick={moveSelection} />
            </div>
          </div>
        </ShellPortal>
      )}
    </Screen>
  );
}
