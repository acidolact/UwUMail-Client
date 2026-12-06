import clsx from "clsx";
import { Icon, IconButton, ICONS } from "@uwusuite/design";
import { useState } from "react";
import type { MailboxView } from "@/backend/types";
import { useT } from "@/i18n";
import type { LabelEntry } from "@/lib/labelFilter";
import { useAccounts } from "@/lib/queries";
import { useSettings } from "@/state/settings";
import { useUi } from "@/state/ui";
import { droppedThreads, isThreadDrag } from "../mail/threadDrag";
import { sameView } from "../mail/view";
import { useLabelActions } from "./labelActions";
import { useLabelCounts, useLabelDirectory } from "./useLabels";

export function labelView(entry: LabelEntry): MailboxView {
  return {
    kind: "label",
    scope: entry.scope,
    labelId: entry.label.id,
    keyword: entry.label.keyword,
    accountIds: entry.accountIds,
  };
}

/** A label's colour as a small dot; a ring without one. */
export function LabelDot({
  color,
  className,
  muted,
}: {
  color: string | null;
  className?: string;
  /** Grey instead of the label's color, for the quiet sidebar. */
  muted?: boolean;
}) {
  const shown = muted ? null : color;
  return (
    <span
      aria-hidden
      className={clsx(
        "size-2.5 shrink-0 rounded-full border",
        muted ? "border-faint bg-faint" : !color && "border-muted",
        className,
      )}
      style={shown ? { backgroundColor: shown, borderColor: shown } : undefined}
    />
  );
}

function LabelItem({ entry, unread }: { entry: LabelEntry; unread: number }) {
  const { t } = useT();
  const view = useUi((s) => s.view);
  const setView = useUi((s) => s.setView);
  const { setOnThreads } = useLabelActions();
  const [dropping, setDropping] = useState(false);
  const target = labelView(entry);
  const active = sameView(view, target);
  const accepts = (event: React.DragEvent) => isThreadDrag(event.dataTransfer);

  return (
    <li>
      <button
        type="button"
        onClick={() => setView(target)}
        aria-current={active ? "page" : undefined}
        title={entry.label.description || entry.label.name}
        onDragOver={(event) => {
          if (!accepts(event)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(event) => {
          setDropping(false);
          if (!accepts(event)) return;
          event.preventDefault();
          const threadIds = droppedThreads(event.dataTransfer);
          if (threadIds.length === 0) return;
          useUi.getState().setCheckedThreadIds([]);
          void setOnThreads(threadIds, entry, true).catch(() => {});
        }}
        className={clsx(
          "flex h-7 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] transition-colors",
          dropping
            ? "bg-pink-tint-strong text-pink-ink ring-2 ring-pink"
            : active
              ? "bg-pink-tint font-medium text-pink-ink"
              : "text-ink hover:bg-pink-tint/50",
        )}
        aria-label={unread > 0 ? t("labels.navUnread", { name: entry.label.name, count: unread }) : undefined}
      >
        <span className="grid size-[17px] shrink-0 place-items-center">
          <LabelDot color={entry.label.color} muted />
        </span>
        <span className="min-w-0 flex-1 truncate">{entry.label.name}</span>
        {unread > 0 && (
          <span className="shrink-0 text-[12px] text-muted tabular-nums">{unread > 999 ? "999+" : unread}</span>
        )}
      </button>
    </li>
  );
}

/**
 * The sidebar's labels, like folders: a click shows the label's mail from every folder, mail
 * dropped on one gets the label. Labels of several places (UwUMail accounts, this device) are
 * shown per place.
 */
export function LabelNav() {
  const { t } = useT();
  // Labels of mailboxes beyond the first stay folded behind one heading, so the sidebar is not two equal lists.
  const [openScopes, setOpenScopes] = useState<Set<string>>(new Set());
  const { entries, loaded } = useLabelDirectory();
  const { data: counts = [] } = useLabelCounts(entries);
  const { data: accounts = [] } = useAccounts();
  const collapsed = useSettings((s) => s.labelsCollapsed);
  const update = useSettings((s) => s.update);
  const openSettings = useUi((s) => s.openSettings);
  const scopes = [...new Set(entries.map((entry) => entry.scope))];
  if (!loaded) return null;

  const placeName = (scope: string) =>
    accounts.find((account) => account.id === scope)?.email ?? t("labels.otherMailboxes");

  return (
    <section className="flex flex-col gap-0.5">
      <div className="group flex items-center">
        <button
          type="button"
          onClick={() => update({ labelsCollapsed: !collapsed })}
          aria-expanded={!collapsed}
          className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 text-[11px] font-semibold text-muted hover:text-ink"
        >
          <span className="min-w-0 flex-1 truncate text-left">{t("labels.title")}</span>
          <Icon icon={ICONS.expand} size="xs" className={clsx("transition-transform", collapsed && "-rotate-90")} />
        </button>
        <IconButton
          icon={ICONS.settings}
          size="sm"
          label={t("labels.manage")}
          onClick={() => openSettings("labels")}
          className="mr-1 size-7! opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
        />
      </div>
      {!collapsed &&
        (entries.length === 0 ? (
          <button
            type="button"
            onClick={() => openSettings("labels")}
            className="flex h-7 items-center gap-2.5 rounded-md px-2.5 text-left text-[13px] text-muted hover:bg-pink-tint/50 hover:text-ink"
          >
            <Icon icon={ICONS.add} size="md" className="shrink-0" />
            {t("labels.create")}
          </button>
        ) : (
          scopes.map((scope, scopeIndex) => {
            const folded = scopeIndex > 0 && !openScopes.has(scope);
            return (
              <div key={scope} className="flex flex-col gap-0.5">
                {scopes.length > 1 &&
                  (scopeIndex === 0 ? (
                    <p className="truncate px-2.5 pt-1 text-[11px] font-semibold text-faint">{placeName(scope)}</p>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={!folded}
                      onClick={() =>
                        setOpenScopes((prev) => {
                          const next = new Set(prev);
                          if (!next.delete(scope)) next.add(scope);
                          return next;
                        })
                      }
                      className="flex min-w-0 items-center gap-2 rounded-md px-2.5 pt-1 text-left text-[11px] font-semibold text-faint hover:text-ink"
                    >
                      <span className="min-w-0 flex-1 truncate">{placeName(scope)}</span>
                      <Icon
                        icon={ICONS.expand}
                        size="xs"
                        className={clsx("transition-transform", folded && "-rotate-90")}
                      />
                    </button>
                  ))}
                {!folded && (
                  <ul
                    aria-label={scopes.length > 1 ? `${t("labels.title")}: ${placeName(scope)}` : t("labels.title")}
                    className="flex flex-col gap-0.5"
                  >
                    {entries.map((entry, index) =>
                      entry.scope === scope ? (
                        <LabelItem
                          key={`${entry.scope}:${entry.label.id}`}
                          entry={entry}
                          unread={counts[index]?.unread ?? 0}
                        />
                      ) : null,
                    )}
                  </ul>
                )}
              </div>
            );
          })
        ))}
    </section>
  );
}
