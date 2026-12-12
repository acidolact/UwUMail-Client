import clsx from "clsx";
import { Button, EmptyState, IconButton, ICONS, Menu as PopupMenu, type MenuItem } from "@uwusuite/design";
import { MAIL, MailIcon, type MailIconName } from "@/components/ui/MailIcon";
import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react";
import { backend } from "@/backend/backend";
import type { LabelRef, ListFilter, ThreadSummary } from "@/backend/types";
import type { SceneName } from "@/components/nyu/scenes";
import { NyuScene } from "@/components/nyu/scenes";
import { useT } from "@/i18n";
import { chipShows, useChipCounts } from "@/lib/chipCounts";
import {
  flattenThreads,
  useAccounts,
  useFolders,
  useMessageActions,
  useThreadActions,
  useThreads,
  useVisibleAccounts,
} from "@/lib/queries";
import { canEmpty, useFolderEdit } from "@/state/folderEdit";
import { useBackupSearch, useBackupsFor } from "../backups/BackupSearch";
import { groupByDay } from "@/lib/dayGroups";
import { usePaneWidths } from "@/lib/paneWidths";
import { groupByLabel, labelGroups, splitLabelSearch, type LabelEntry } from "@/lib/labelFilter";
import { useSettings } from "@/state/settings";
import { toast } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { openDraftThread } from "../compose/openDraft";
import { LabelDot } from "../labels/LabelNav";
import { useLabelDirectory } from "../labels/useLabels";
import { WorkspaceSwitch } from "../workspaces/WorkspaceSwitch";
import { useWorkspaceName } from "../workspaces/workspaces";
import { codeFor } from "../verification/format";
import { useVerificationCodes } from "../verification/useVerificationCodes";
import { VerificationCodeBar } from "../verification/VerificationCodeBar";
import { MailSearch, SEARCH_INPUT_ID } from "./MailSearch";
import { useSelectionActions } from "./selection";
import { useSnoozedRows } from "./snooze";
import { useLeavingRows } from "./leavingRows";
import { ThreadRow } from "./ThreadRow";
import { useViewInfo } from "./view";

const FILTERS: ListFilter[] = ["all", "unread", "flagged", "attachments"];

const FILTER_ICONS: Record<ListFilter, MailIconName> = {
  all: "inbox",
  unread: "unread",
  flagged: "flag",
  attachments: "paperclip",
};

const EMPTY_SCENES = {
  noAccount: "noAccount",
  workspace: "noAccount",
  offline: "offline",
  search: "search",
  inbox: "inbox",
  other: "emptyFolder",
} as const satisfies Record<string, SceneName>;

export { SEARCH_INPUT_ID };

interface ThreadListProps {
  variant: "simple" | "pro";
  className?: string;
  style?: CSSProperties;
  /** The search sits in the title bar (Windows, Linux), not in the list header. */
  searchInTitleBar?: boolean;
}

export function ThreadList({ variant, className, style, searchInTitleBar = false }: ThreadListProps) {
  const { t } = useT();
  const view = useUi((s) => s.view);
  const filter = useUi((s) => s.filter);
  const search = useUi((s) => s.search);
  const selectedThreadId = useUi((s) => s.selectedThreadId);
  const { setFilter, selectThread, setVisibleThreadIds, setFolderDrawerOpen, setAddAccountOpen, openSettings } =
    useUi.getState();
  const info = useViewInfo(view);
  const snoozedRows = useSnoozedRows(view);
  const { data: accounts = [] } = useAccounts();
  const { data: folders = [] } = useFolders();
  const emptiable = view.kind === "folder" ? folders.find((f) => f.id === view.folderId && canEmpty(f)) : undefined;
  const backupsFor = useBackupsFor(emptiable);
  const { accounts: shown, loaded: accountsLoaded } = useVisibleAccounts();
  const workspaceName = useWorkspaceName();
  const activeWorkspace = useSettings((s) => s.activeWorkspace);
  const { refresh } = useMessageActions();
  const threadActions = useThreadActions();
  const density = useSettings((s) => s.listDensity);
  const [refreshing, setRefreshing] = useState(false);
  const checked = useUi((s) => s.checkedThreadIds);
  const setChecked = useUi((s) => s.setCheckedThreadIds);
  const selection = useSelectionActions();
  // Where a Shift+click range starts, and where Shift+↑/↓ last got to.
  const cursor = useUi((s) => s.selectionCursor);
  const setAnchor = useUi((s) => s.setSelectionAnchor);

  const { entries: labelEntries, loaded: labelsLoaded } = useLabelDirectory();
  const groupedByLabel = useSettings((s) => s.groupByLabel);
  const updateSettings = useSettings((s) => s.update);
  const { text: searchText, names: labelNames } = splitLabelSearch(search);
  const labelFilters: LabelRef[][] = labelGroups(labelNames, labelEntries);
  // `label:` waits for the labels, rather than briefly finding nothing.
  const query = useThreads(view, filter, searchText, labelFilters, labelNames.length === 0 || labelsLoaded);
  // Called after the list: the engine counts synchronously, so the rows are asked for first.
  const counts = useChipCounts(view);
  // The header's second line: how many mails the view holds and how many are unread.
  const summary = counts.filters
    ? t("list.summary", { count: counts.filters.all, unread: counts.filters.unread })
    : info.subtitle;
  // Empty filters hide; "All" and the picked one stay.
  const filterChips = FILTERS.filter((item) =>
    chipShows(counts, counts.filters?.[item], item === "all" || filter === item),
  );
  const loaded = flattenThreads(query.data?.pages);
  const sections = groupedByLabel ? groupByLabel(loaded, labelEntries) : null;
  const codes = useVerificationCodes();
  const threads = sections ? sections.flatMap((section) => section.items) : loaded;
  // Deleted rows stay for their exit; everything else (ids, ranges, keys) goes by `threads`.
  const { rows: shownRows, leaving } = useLeavingRows(threads);
  const ids = threads.map((thread) => thread.id).join("|");
  useEffect(() => {
    setVisibleThreadIds(ids ? ids.split("|") : []);
  }, [ids, setVisibleThreadIds]);

  // Rows of the view that was shown before stay up while the new one loads: dimmed and out of reach.
  const stale = query.isPlaceholderData;
  // A refresh that failed with the list on screen: the rows stay and the person is told.
  const refreshFailed = query.isRefetchError && !query.isFetchNextPageError;
  useEffect(() => {
    if (refreshFailed) toast(t("list.error.refresh"), "error");
  }, [refreshFailed, query.errorUpdatedAt, t]);

  const listRef = useRef<HTMLDivElement>(null);
  // Keeps the row the keyboard moved to in sight.
  const focusRow = cursor ?? selectedThreadId;
  useEffect(() => {
    if (!focusRow) return;
    listRef.current?.querySelector(`[data-thread-id="${CSS.escape(focusRow)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focusRow]);

  const showAccount = shown.length > 1 && view.kind === "unified";
  const checkedThreads = threads.filter((thread) => checked.includes(thread.id));
  const anyUnread = checkedThreads.some((thread) => thread.unreadCount > 0);
  const allFlagged = checkedThreads.length > 0 && checkedThreads.every((thread) => thread.flagged);
  // The ticks of these rows go; the ones ticked meanwhile stay.
  const clearTicks = (ids: string[]) => setChecked(useUi.getState().checkedThreadIds.filter((id) => !ids.includes(id)));
  // The ticks go once the action went through. `clearAfter` false: the action clears them itself.
  const runOnChecked = (action: (threadIds: string[]) => Promise<unknown>, clearAfter = true) => {
    const ids = checked;
    void action(ids).then((ok) => {
      if (clearAfter && ok !== false) clearTicks(ids);
    });
  };
  // A right-click on a row: its actions, for the ticked rows when it is one of them.
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; threadIds: string[] } | null>(null);
  const rowMenuItems = (threadIds: string[]): MenuItem[] => {
    const rows = threads.filter((thread) => threadIds.includes(thread.id));
    const unread = rows.some((thread) => thread.unreadCount > 0);
    const done = () => clearTicks(threadIds);
    const doneIf = (ok: boolean) => {
      if (ok) done();
    };
    return [
      ...(labelEntries.length > 0 || labelsLoaded
        ? [{ label: t("labels.pick"), onSelect: () => useUi.getState().openLabeling({ threadIds }) }]
        : []),
      { label: t("reader.archive"), onSelect: () => void selection.archive(threadIds).then(doneIf) },
      {
        label: unread ? t("list.markRead") : t("reader.markUnread"),
        onSelect: () => void selection.read(threadIds, unread).then(doneIf),
      },
      { label: t("reader.move"), onSelect: () => void selection.move(threadIds, done) },
      { label: t("snooze.action"), onSelect: () => void selection.snooze(threadIds, done) },
      ...(info.isSnoozed
        ? [{ label: t("snooze.unsnooze"), onSelect: () => void selection.unsnooze(threadIds).then(doneIf) }]
        : []),
      {
        label: info.isJunk ? t("reader.notSpam") : t("reader.spam"),
        onSelect: () => void selection.spam(threadIds, !info.isJunk).then(doneIf),
      },
      {
        label: info.isTrash ? t("reader.deleteForever") : t("reader.trash"),
        danger: true,
        onSelect: () => void selection.trash(threadIds).then(doneIf),
      },
    ];
  };
  const renderRow = (thread: ThreadSummary) => (
    <ThreadRow
      key={thread.id}
      thread={thread}
      variant={variant}
      density={density}
      selected={thread.id === selectedThreadId}
      accounts={accounts}
      showAccount={showAccount}
      actions={threadActions}
      checked={checked.includes(thread.id)}
      leaving={leaving.has(thread.id)}
      dragIds={checked.includes(thread.id) ? checked : [thread.id]}
      inTrash={info.isTrash}
      inJunk={info.isJunk}
      snoozedUntil={snoozedRows?.get(thread.id)}
      code={codeFor(codes, thread.id)}
      onContextMenu={(event) => {
        event.preventDefault();
        const threadIds = checked.includes(thread.id) ? checked : [thread.id];
        setRowMenu({ x: event.clientX, y: event.clientY, threadIds });
      }}
      onSelect={(event) => {
        const anchor = useUi.getState().selectionAnchor ?? selectedThreadId;
        if (event.ctrlKey || event.metaKey) {
          setChecked(checked.includes(thread.id) ? checked.filter((id) => id !== thread.id) : [...checked, thread.id]);
          setAnchor(thread.id);
        } else if (event.shiftKey && anchor) {
          const order = threads.map((item) => item.id);
          const start = order.indexOf(anchor);
          const end = order.indexOf(thread.id);
          if (start >= 0) {
            const range = order.slice(Math.min(start, end), Math.max(start, end) + 1);
            setChecked([...new Set([...checked, ...range])]);
            // Shift+↑/↓ carry on from here.
            setAnchor(anchor, thread.id);
          }
        } else if (info.isDrafts) {
          setAnchor(thread.id);
          void openDraftThread(thread.id);
        } else {
          selectThread(thread.id);
        }
      }}
    />
  );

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

  return (
    <section
      className={clsx("flex h-full min-w-0 flex-col bg-surface", className)}
      style={style}
      aria-label={info.title}
    >
      <header className={clsx("flex flex-col gap-2", variant === "pro" ? "px-4 pb-2" : "px-4 pt-3 pb-1.5")}>
        <div
          className={clsx(
            "flex items-center gap-2",
            variant === "pro" && "-mx-4 h-[52px] shrink-0 border-b border-hairline px-4",
          )}
        >
          {variant === "pro" && (
            <IconButton
              icon={MAIL.sidebar}
              size="sm"
              label={t("nav.menu")}
              onClick={() => usePaneWidths.getState().toggleNav()}
              className="-ml-1"
            />
          )}
          {variant === "simple" && (
            <IconButton
              icon={ICONS.menu}
              label={t("nav.menu")}
              onClick={() => setFolderDrawerOpen(true)}
              className="-ml-1"
            />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="t-strong truncate">
              {info.title}
              {backend().kind === "demo" && <span className="font-normal text-muted"> · {t("status.demoShort")}</span>}
            </h1>
            {summary && <p className="t-caption t-nums truncate text-muted">{summary}</p>}
          </div>
          {variant === "simple" && (
            <IconButton
              icon={MAIL.compose}
              size="sm"
              label={t("nav.compose")}
              onClick={() => useUi.getState().openCompose({ mode: "new" })}
            />
          )}
          {emptiable && (
            <Button
              size="sm"
              variant="ghost"
              icon={MAIL.junk}
              disabled={emptiable.total === 0}
              onClick={() => useFolderEdit.getState().open({ kind: "empty", folder: emptiable })}
            >
              {emptiable.role === "junk" ? t("folders.emptyJunk") : t("folders.emptyTrash")}
            </Button>
          )}
          {backupsFor && (
            <Button
              size="sm"
              variant="ghost"
              icon={ICONS.restore}
              onClick={() => useBackupSearch.getState().open(backupsFor)}
            >
              {t("backups.open")}
            </Button>
          )}
          <div className="uwu-capsule">
            {labelEntries.length > 0 && (
              <button
                type="button"
                title={groupedByLabel ? t("labels.ungroup") : t("labels.group")}
                aria-label={groupedByLabel ? t("labels.ungroup") : t("labels.group")}
                aria-pressed={groupedByLabel}
                onClick={() => updateSettings({ groupByLabel: !groupedByLabel })}
              >
                <MailIcon name="tag" size={18} />
              </button>
            )}
            <button
              type="button"
              title={t("list.refresh")}
              aria-label={t("list.refresh")}
              onClick={async () => {
                setRefreshing(true);
                await refresh();
                setRefreshing(false);
              }}
            >
              <MailIcon name="refresh" size={18} className={clsx(refreshing && "animate-spin")} />
            </button>
          </div>
        </div>

        {/* Pro has the switch in the sidebar; here the sidebar is folded away. */}
        {variant === "simple" && <WorkspaceSwitch />}

        {/* The pro layout has the search in the toolbar over the reader (ReaderToolbar). */}
        {variant === "simple" && !searchInTitleBar && <MailSearch />}

        {/* The capsules stay in place under the selection bar: they alone give the row its height,
            so ticking mails never moves the list. */}
        <div className="relative">
          <div
            className={clsx("flex min-w-0 gap-1.5", checked.length > 0 && "invisible")}
            role="toolbar"
            aria-label={t("list.search")}
          >
            {filterChips.map((item) => (
              <button
                key={item}
                type="button"
                title={t(`filter.${item}`)}
                aria-label={t(`filter.${item}`)}
                aria-pressed={filter === item}
                className={FILTER_PILL}
                onClick={() => setFilter(item)}
              >
                <MailIcon name={FILTER_ICONS[item]} size={16} />
                {filter === item && <span className="min-w-0 truncate">{t(`filter.${item}`)}</span>}
              </button>
            ))}
          </div>
          {checked.length > 0 && (
            <div
              className="absolute inset-x-0 top-0 flex h-7 items-center gap-0.5 rounded-full bg-pink-tint pr-1 pl-1 text-pink-ink"
              role="toolbar"
              aria-label={t("list.selected", { count: checked.length })}
            >
              <IconButton icon={MAIL.xmark} size="sm" label={t("list.clearSelection")} onClick={() => setChecked([])} />
              <span className="t-strong t-nums min-w-0 flex-1 truncate px-1">
                {t("list.selected", { count: checked.length })}
              </span>
              <IconButton
                icon={MAIL.archive}
                size="sm"
                label={t("reader.archive")}
                onClick={() => runOnChecked(selection.archive)}
              />
              <IconButton
                icon={info.isTrash ? MAIL.junk : MAIL.trash}
                size="sm"
                label={info.isTrash ? t("reader.deleteForever") : t("reader.trash")}
                onClick={() => runOnChecked(selection.trash)}
              />
              <IconButton
                icon={MAIL.unread}
                size="sm"
                label={anyUnread ? t("list.markRead") : t("reader.markUnread")}
                onClick={() => runOnChecked((ids) => selection.read(ids, anyUnread))}
              />
              <IconButton
                icon={MAIL.flag}
                size="sm"
                label={t("reader.flag")}
                onClick={() => runOnChecked((ids) => selection.flag(ids, !allFlagged))}
              />
              <IconButton
                icon={MAIL.folder}
                size="sm"
                label={t("reader.move")}
                onClick={() => runOnChecked((ids) => selection.move(ids, () => clearTicks(ids)), false)}
              />
              <IconButton
                icon={MAIL.tag}
                size="sm"
                label={t("labels.pick")}
                onClick={() => useUi.getState().openLabeling({ threadIds: checked })}
              />
              <IconButton
                icon={info.isJunk ? ICONS.notSpam : MAIL.junk}
                size="sm"
                label={info.isJunk ? t("reader.notSpam") : t("reader.spam")}
                onClick={() => runOnChecked((ids) => selection.spam(ids, !info.isJunk))}
              />
            </div>
          )}
        </div>

        <VerificationCodeBar codes={codes} className="-mx-1 px-1" />
      </header>

      <div
        ref={listRef}
        data-thread-list
        aria-busy={stale}
        inert={stale}
        className={clsx(
          "flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-4",
          stale && "pointer-events-none opacity-50",
          density === "compact" ? "gap-px" : "gap-1",
          variant === "pro" && "border-t border-hairline pt-2",
        )}
      >
        {query.isPending || (stale && threads.length === 0) ? (
          <p className="t-ui px-6 py-10 text-center text-muted">{t("list.loading")}</p>
        ) : query.isError && threads.length === 0 ? (
          <EmptyState
            art={<NyuScene name="loadError" />}
            compact={variant === "pro"}
            title={t("list.error.title")}
            body={t("list.error.body")}
            action={
              <Button icon={MAIL.refresh} busy={query.isRefetching} onClick={() => void query.refetch()}>
                {t("list.error.retry")}
              </Button>
            }
            className="t-empty h-full"
          />
        ) : shownRows.length === 0 ? (
          <EmptyState
            art={<NyuScene name={EMPTY_SCENES[empty]} />}
            compact={variant === "pro"}
            title={t(`list.empty.${empty}.title`, { name: workspaceName(activeWorkspace) })}
            body={t(`list.empty.${empty}.body`)}
            action={
              empty === "noAccount" ? (
                <Button variant="primary" icon={MAIL.plus} onClick={() => setAddAccountOpen(true)}>
                  {t("nav.addAccount")}
                </Button>
              ) : (
                empty === "workspace" && (
                  <Button variant="primary" icon={MAIL.person} onClick={() => openSettings("accounts")}>
                    {t("workspace.assign")}
                  </Button>
                )
              )
            }
            className="t-empty h-full"
          />
        ) : (
          <>
            {sections
              ? sections.map((section) => (
                  <Fragment key={section.entry ? `${section.entry.scope}:${section.entry.label.id}` : "none"}>
                    <SectionHeading entry={section.entry} count={section.items.length} />
                    {section.items.map((thread) => renderRow(thread))}
                  </Fragment>
                ))
              : snoozedRows
                ? shownRows.map((thread) => renderRow(thread))
                : groupByDay(shownRows, (thread) => thread.lastDate).map((day, index) => (
                    <Fragment key={`${day.group}-${index}`}>
                      <h2 className="t-caption-strong sticky top-0 z-[1] bg-surface px-3 pt-2 pb-1 text-muted">
                        {t(`list.day.${day.group}`)}
                      </h2>
                      {day.items.map((thread) => renderRow(thread))}
                    </Fragment>
                  ))}
            {rowMenu && (
              <div
                className="fixed z-40"
                style={{ left: rowMenu.x, top: rowMenu.y }}
                onContextMenu={(event) => event.preventDefault()}
              >
                <PopupMenu
                  open
                  onOpenChange={(open) => !open && setRowMenu(null)}
                  align={rowMenu.x > window.innerWidth - 240 ? "end" : "start"}
                  side={rowMenu.y > window.innerHeight - 300 ? "above" : "below"}
                  items={rowMenuItems(rowMenu.threadIds)}
                  trigger={() => <span className="block size-0" />}
                />
              </div>
            )}
            {query.hasNextPage && (
              <div className="flex justify-center p-4">
                <Button size="sm" busy={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                  {t("list.loadMore")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** A filter capsule: an icon on a grey fill; the one that is on is filled with the accent, names itself and takes the free room. */
const FILTER_PILL =
  "t-secondary t-w-600 flex h-7 min-w-9 shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-full bg-[var(--uwu-fill)] px-2.5 whitespace-nowrap text-muted transition-colors hover:bg-[var(--uwu-fill-strong)] active:scale-[0.96] aria-pressed:min-w-0 aria-pressed:flex-1 aria-pressed:bg-pink-solid aria-pressed:text-on-pink";

/** The heading of a section of the list grouped by label. */
function SectionHeading({ entry, count }: { entry: LabelEntry | null; count: number }) {
  const { t } = useT();
  return (
    <h2 className="t-caption-strong sticky top-0 z-[1] flex items-center gap-2 bg-surface px-3 pt-3 pb-1 text-muted">
      {entry ? <LabelDot color={entry.label.color} /> : <MailIcon name="tag" size={12} />}
      <span className="min-w-0 truncate">{entry ? entry.label.name : t("labels.none")}</span>
      <span className="t-secondary t-nums text-faint">{count}</span>
    </h2>
  );
}
