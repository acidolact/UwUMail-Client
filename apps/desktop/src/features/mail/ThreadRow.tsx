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
  const sel = selected && !checked;
  const onSel = "text-on-pink";

  return (
    <div
      data-thread-id={thread.id}
      onContextMenu={onContextMenu}
      draggable={dragIds !== undefined}
      onDragStart={(event) => {
        if (!dragIds) return;
        startThreadDrag(event.dataTransfer, dragIds);
      }}
      onDragEnd={endThreadDrag}
      className={clsx(
        "group relative mx-1.5 flex rounded-md text-left transition-colors",
        "after:pointer-events-none after:absolute after:right-0 after:bottom-0 after:h-px after:bg-hairline",
        compact
          ? "gap-2.5 py-2 pr-3 pl-1 after:left-[62px]"
          : clsx("gap-3 py-3 pr-3 pl-1", variant === "pro" ? "after:left-[74px]" : "after:left-[78px]"),
        sel
          ? "bg-pink-solid text-on-pink after:hidden"
          : checked
            ? "bg-pink-tint after:hidden"
            : "hover:bg-pink-tint/45 active:bg-pink-tint",
        !sel && "hover:after:opacity-0",
        checked && "ring-1 ring-pink/40",
      )}
    >
      {/* The whole card opens the thread; the quick actions sit above this button. */}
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

      {/* Centered on the picture: 28, 36 or 40 px tall. */}
      <span
        className={clsx(
          "pointer-events-none flex w-2.5 shrink-0 justify-center",
          compact ? "pt-[9px]" : variant === "pro" ? "pt-[13px]" : "pt-[15px]",
        )}
      >
        {unread && <span aria-hidden className={clsx("size-2.5 rounded-full", sel ? "bg-on-pink" : "bg-pink")} />}
      </span>

      <span className="pointer-events-none relative flex h-fit shrink-0">
        <Avatar address={lead} size={compact ? "sm" : variant === "pro" ? "list" : "md"} />
        {checked && (
          <span className="absolute inset-0 grid place-items-center rounded-full bg-pink-solid text-on-pink">
            <MailIcon name="check" size={16} />
          </span>
        )}
      </span>

      <span className={clsx("pointer-events-none flex min-w-0 flex-1 flex-col", compact ? "gap-0" : "gap-0.5")}>
        <span className="flex items-baseline gap-2">
          <span
            className={clsx(
              "min-w-0 flex-1 truncate leading-snug font-semibold",
              sel ? onSel : "text-ink",
              compact ? "text-type-callout" : "text-type-headline",
            )}
          >
            {thread.hasDraft && (
              <span className={clsx("mr-1.5 font-semibold", sel ? onSel : "text-danger-ink")}>
                {t("reader.draft")}
                {names && ","}
              </span>
            )}
            {names}
            {thread.messageCount > 1 && (
              <span
                className={clsx("ml-1.5 text-type-caption1 font-semibold tabular-nums", sel ? onSel : "text-muted")}
              >
                {thread.messageCount}
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 self-center transition-opacity group-hover:opacity-0">
            {thread.hasAttachments && <MailIcon name="paperclip" size={12} className={sel ? onSel : "text-muted"} />}
            {thread.flagged && (
              <MailIcon
                name="flag"
                size={12}
                className={sel ? "fill-current text-on-pink" : "fill-warning text-warning"}
              />
            )}
            {snoozedUntil && <MailIcon name="bell" size={12} className={sel ? onSel : "text-pink-ink"} />}
            <span
              className={clsx(
                "text-type-subheadline tabular-nums",
                sel ? onSel : snoozedUntil ? "text-pink-ink" : "text-muted",
              )}
            >
              {date}
            </span>
            <MailIcon name="chevR" size={12} className={clsx("-ml-0.5", sel ? onSel : "text-faint")} />
          </span>
        </span>

        {compact ? (
          <span className="flex min-w-0 items-center gap-1.5 text-type-subheadline">
            {code && <SubjectCodeChip code={code} />}
            <span className="min-w-0 truncate">
              <span className={clsx(sel ? onSel : "text-ink", unread && "font-semibold")}>{subject}</span>
              <span className={sel ? onSel : "text-muted"}> · {thread.snippet}</span>
            </span>
          </span>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-1.5">
              {code && <SubjectCodeChip code={code} />}
              <span
                className={clsx(
                  "min-w-0 truncate text-type-subheadline leading-snug",
                  sel ? onSel : "text-ink",
                  unread && "font-semibold",
                )}
              >
                {subject}
              </span>
            </span>
            <span className={clsx("line-clamp-2 text-type-subheadline leading-snug", sel ? onSel : "text-muted")}>
              {thread.snippet}
            </span>
          </>
        )}
      </span>

      {!readOnly && (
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
