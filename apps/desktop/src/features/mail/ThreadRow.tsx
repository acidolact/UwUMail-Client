import clsx from "clsx";
import { Icon, type IconProps, ICONS } from "@uwusuite/design";
import type { Account, ThreadSummary } from "@/backend/types";
import { Avatar } from "@/components/ui/Avatar";
import { MAIL, MailIcon } from "@/components/ui/MailIcon";
import { useT } from "@/i18n";
import { displayName, formatListDate } from "@/lib/format";
import type { useThreadActions } from "@/lib/queries";
import type { ListDensity } from "@/state/settings";
import { isReadOnly } from "@/state/sharedMailboxes";
import type { VerificationCode } from "../verification/types";
import { SubjectCodeChip } from "../verification/VerificationCodeBar";
import { formatSnoozeTime } from "./snooze";
import { endThreadDrag, startThreadDrag } from "./threadDrag";
import "./ThreadRow.css";

interface ThreadRowProps {
  thread: ThreadSummary;
  variant: "simple" | "pro";
  density: ListDensity;
  selected: boolean;
  accounts: Account[];
  showAccount: boolean;
  actions: ReturnType<typeof useThreadActions>;
  onSelect: (event: React.MouseEvent) => void;
  /** Ticked for actions on several conversations. */
  checked?: boolean;
  /** Thread ids a drag from this row carries (desktop), or none to not drag. */
  dragIds?: string[];
  /** The row sits in the trash, where deleting means for good. */
  inTrash?: boolean;
  /** The row sits in junk, where "spam" means "not spam". */
  inJunk?: boolean;
  /** When the row's snooze ends (in the Snoozed folder): shown instead of its date. */
  snoozedUntil?: string;
  onContextMenu?: (event: React.MouseEvent) => void;
  /** A working sign-in code in the conversation: marked before the subject. */
  code?: VerificationCode;
  /** The phone list: the sender's picture before the text (its selection circle sits on it) and the card's quick actions. */
  showAvatar?: boolean;
  /** The conversation is being deleted: the row plays its exit (mac-motion.css) and cannot be used. */
  leaving?: boolean;
}

function QuickAction({
  icon: Glyph,
  label,
  active,
  compact,
  onClick,
}: {
  icon: IconProps["icon"];
  label: string;
  active?: boolean;
  compact: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      // Mouse shortcuts only: the keyboard already has e, !, #, u and s, and a Tab stop per button would drag.
      tabIndex={-1}
      title={label}
      aria-label={label}
      onClick={onClick}
      className={clsx(
        "inline-flex items-center justify-center rounded-md transition-colors",
        compact ? "size-6" : "size-[26px]",
        active ? "text-pink" : "text-muted hover:bg-pink-tint hover:text-pink-ink",
      )}
    >
      <Icon icon={Glyph} size={compact ? "xs" : "sm"} className={clsx(active && "fill-current")} />
    </button>
  );
}

export function ThreadRow({
  thread,
  variant,
  density,
  selected,
  accounts,
  actions,
  onSelect,
  checked = false,
  dragIds,
  inTrash = false,
  inJunk = false,
  snoozedUntil,
  onContextMenu,
  code,
  showAvatar = false,
  leaving = false,
}: ThreadRowProps) {
  const { t, i18n } = useT();
  const compact = density === "compact";
  const unread = thread.unreadCount > 0;
  // Show the other people in the conversation; fall back to everyone when it's only me.
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()));
  const others = thread.participants.filter((p) => !mine.has(p.email.toLowerCase()));
  // A draft on its own has only me in it; the red label says enough then.
  const people = others.length > 0 ? others : thread.hasDraft ? [] : thread.participants;
  const lead = people[people.length - 1] ?? thread.participants[0] ?? { email: "?" };
  const names = people.map(displayName).join(", ");
  const date = snoozedUntil
    ? t("snooze.until", { time: formatSnoozeTime(snoozedUntil) })
    : formatListDate(thread.lastDate, i18n.language, t("common.yesterday"));
  // A read-only shared mailbox's mail only reads.
  const readOnly = thread.accountIds.length > 0 && thread.accountIds.every((id) => isReadOnly(accounts, id));
  const subject = thread.subject || t("reader.noSubject");
  // The open row is filled with the accent and its text turns white, like the selected row in Mail.
  // When the focus is outside the list, ThreadRow.css turns the fill grey.
  const sel = selected && !checked;
  // A ticked row on the desktop is filled like the open one (ThreadRow.css), so no text keeps its own colour on it.
  const filled = selected || (checked && !showAvatar);

  return (
    <div
      data-thread-id={thread.id}
      data-state={sel ? "selected" : checked ? "checked" : undefined}
      data-avatar={showAvatar || undefined}
      data-leaving={leaving || undefined}
      inert={leaving}
      // Focusable by mouse, so that a click in WebKit puts the focus inside the list (:focus-within in ThreadRow.css).
      tabIndex={-1}
      onContextMenu={onContextMenu}
      draggable={dragIds !== undefined}
      onDragStart={(event) => {
        if (!dragIds) return;
        startThreadDrag(event.dataTransfer, dragIds);
      }}
      onDragEnd={endThreadDrag}
      className={clsx(
        "thread-row group relative mx-1.5 flex rounded-[10px] text-left transition-colors focus:outline-none",
        "after:pointer-events-none after:absolute after:right-0 after:bottom-0 after:h-[0.5px] after:bg-hairline",
        showAvatar
          ? compact
            ? "gap-2.5 py-2 pr-3 pl-1 after:left-[62px]"
            : clsx("gap-3 py-3 pr-3 pl-1", variant === "pro" ? "after:left-[74px]" : "after:left-[78px]")
          : clsx("gap-2 pr-2.5 pl-2 after:left-6", compact ? "py-1.5" : "py-2"),
        sel || checked ? "after:hidden" : "hover:after:opacity-0",
        // The phone list keeps its tint: the picture carries the tick there.
        checked && showAvatar && "bg-pink-tint ring-1 ring-pink/40",
      )}
    >
      {/* The whole row opens the thread. */}
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? "true" : undefined}
        aria-pressed={checked || undefined}
        aria-label={[unread && t("list.unread"), thread.hasDraft && t("reader.draft"), names, subject, date]
          .filter(Boolean)
          .join(", ")}
        className="absolute inset-0 rounded-[inherit] focus-visible:shadow-focus focus-visible:outline-none"
      />

      {/* The unread dot: 8px, level with the sender line. */}
      <span
        className={clsx(
          "pointer-events-none flex shrink-0 justify-center",
          showAvatar
            ? clsx("w-2.5", compact ? "pt-[9px]" : variant === "pro" ? "pt-[13px]" : "pt-[15px]")
            : "w-2 pt-[5px]",
        )}
      >
        {unread && <span aria-hidden className={clsx("row-dot rounded-full", showAvatar ? "size-2.5" : "size-2")} />}
      </span>

      {showAvatar && (
        <span className="pointer-events-none relative flex h-fit shrink-0">
          <Avatar address={lead} size={compact ? "sm" : variant === "pro" ? "list" : "md"} />
          {checked && (
            <span className="absolute inset-0 grid place-items-center rounded-full bg-pink-solid text-on-pink">
              <MailIcon name="check" size={16} />
            </span>
          )}
        </span>
      )}

      <span className="pointer-events-none flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex items-baseline gap-2">
          <span className="t-strong min-w-0 flex-1 truncate">
            {thread.hasDraft && (
              <span className={clsx("t-w-600 mr-1.5", !filled && "text-danger-ink")}>
                {t("reader.draft")}
                {names && ","}
              </span>
            )}
            {names}
            {thread.messageCount > 1 && <span className="t-caption t-nums row-sub ml-1.5">{thread.messageCount}</span>}
          </span>
          <span
            className={clsx(
              "t-secondary t-nums shrink-0",
              !filled && snoozedUntil ? "text-pink-ink" : "row-sub",
              showAvatar && "transition-opacity group-hover:opacity-0",
            )}
          >
            {date}
          </span>
        </span>

        <span className="flex items-center gap-1.5">
          {code && <SubjectCodeChip code={code} />}
          <span className="t-secondary min-w-0 flex-1 truncate">{subject}</span>
          <span className="row-sub flex shrink-0 items-center gap-1">
            {snoozedUntil && <MailIcon name="bell" size={12} className={clsx(!filled && "text-pink-ink")} />}
            {thread.hasAttachments && <MailIcon name="paperclip" size={12} />}
            {thread.flagged && <MailIcon name="flag" size={12} className="row-flag fill-current" />}
          </span>
        </span>

        <span className={clsx("t-secondary row-sub", compact ? "line-clamp-1" : "line-clamp-2")}>{thread.snippet}</span>
      </span>

      {showAvatar && !readOnly && (
        <span
          className={clsx(
            "absolute right-2 hidden -translate-y-1/2 items-center gap-0.5 rounded-md border border-hairline bg-surface p-0.5 group-hover:flex",
            // Centered on the first line, where the date was.
            compact ? "top-[18px]" : "top-[22px]",
          )}
        >
          <QuickAction
            icon={MAIL.archive}
            label={t("reader.archive")}
            compact={compact}
            onClick={() => void actions.archive(thread)}
          />
          <QuickAction
            icon={inJunk ? ICONS.notSpam : MAIL.junk}
            label={inJunk ? t("reader.notSpam") : t("reader.spam")}
            compact={compact}
            onClick={() => void actions.spam(thread, !inJunk)}
          />
          <QuickAction
            icon={inTrash ? MAIL.junk : MAIL.trash}
            label={inTrash ? t("reader.deleteForever") : t("reader.trash")}
            compact={compact}
            onClick={() => void actions.trash(thread)}
          />
          <QuickAction
            icon={unread ? MAIL.unread : MAIL.envelope}
            label={unread ? t("list.markRead") : t("reader.markUnread")}
            compact={compact}
            onClick={() => void actions.toggleRead(thread)}
          />
          <QuickAction
            icon={MAIL.flag}
            label={thread.flagged ? t("reader.unflag") : t("reader.flag")}
            active={thread.flagged}
            compact={compact}
            onClick={() => void actions.toggleFlag(thread)}
          />
        </span>
      )}
    </div>
  );
}
