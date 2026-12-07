import clsx from "clsx";
import { Icon, IconButton } from "@uwusuite/design";
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { withSearchTerm } from "@/lib/searchQuery";
import { modKey } from "@/lib/platform";
import { useUi } from "@/state/ui";
import { SearchHelp } from "./SearchHelp";
import { MAIL } from "@/components/ui/MailIcon";

export const SEARCH_INPUT_ID = "uwu-search";

/**
 * The mail search. In the list header, or in the middle of the title bar on Windows and Linux
 * (`compact`, 28 px). Only one of them is on screen, so ⌘K/Ctrl+K finds it by id.
 */
export function MailSearch({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { t } = useT();
  const search = useUi((s) => s.search);
  const setSearch = useUi((s) => s.setSearch);
  const [draft, setDraft] = useState(search);
  useEffect(() => {
    const timer = setTimeout(() => setSearch(draft), 180);
    return () => clearTimeout(timer);
  }, [draft, setSearch]);

  return (
    <div className={clsx("group/search relative", className)}>
      <Icon
        icon={MAIL.search}
        size="sm"
        className={clsx("pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted", "left-2.5")}
      />
      <input
        id={SEARCH_INPUT_ID}
        type="search"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setDraft("");
            event.currentTarget.blur();
          }
        }}
        placeholder={compact ? t("titlebar.search") : t("list.search")}
        aria-label={t("list.search")}
        className={clsx(
          "w-full border placeholder:text-muted focus:border-pink focus:bg-surface focus:shadow-focus focus:outline-none [&::-webkit-search-cancel-button]:hidden",
          compact
            ? "h-7 rounded-[10px] border-hairline bg-canvas pr-16 pl-8 text-[12.5px]"
            : "h-8 rounded-[10px] border-transparent bg-canvas pr-14 pl-8 text-[13px]",
        )}
      />
      {/*
       * Lies over the whole field, with no translate or z-index of its own: either would keep the
       * help's popup under the list's sticky headings and rows. The popup is placed against this box,
       * so it is never wider than the field.
       */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-end pr-1">
        {compact && !draft && (
          <kbd className="pointer-events-none mr-1 rounded-md border border-hairline px-1.5 font-sans text-[10.5px] font-semibold text-muted">
            {modKey} K
          </kbd>
        )}
        {!compact && (
          <div className="invisible group-focus-within/search:visible group-hover/search:visible">
            <SearchHelp
              onInsert={(term) => {
                setDraft(withSearchTerm(draft, term));
                document.getElementById(SEARCH_INPUT_ID)?.focus();
              }}
            />
          </div>
        )}
        {draft && (
          <IconButton
            icon={MAIL.xmark}
            size="sm"
            label={t("list.clearSearch")}
            onClick={() => setDraft("")}
            className="pointer-events-auto"
          />
        )}
      </div>
    </div>
  );
}
