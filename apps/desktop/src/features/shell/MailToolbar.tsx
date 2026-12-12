import { MailIcon } from "@/components/ui/MailIcon";
import { useT } from "@/i18n";
import { useUi } from "@/state/ui";
import { MailSearch } from "../mail/MailSearch";

/**
 * The toolbar over the reader column (52 px, as tall as the list's header beside it): the capsule
 * with "write", and the search at the right end. On Windows and Linux the search sits in the title
 * bar instead (`searchInTitleBar`).
 */
export function ReaderToolbar({ searchInTitleBar }: { searchInTitleBar: boolean }) {
  const { t } = useT();
  const openCompose = useUi((s) => s.openCompose);
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-hairline bg-surface px-3">
      <div className="uwu-capsule">
        <button
          type="button"
          title={t("nav.compose")}
          aria-label={t("nav.compose")}
          onClick={() => openCompose({ mode: "new" })}
        >
          <MailIcon name="compose" size={18} />
        </button>
      </div>
      {!searchInTitleBar && <MailSearch toolbar className="ml-auto max-w-60 min-w-30 flex-1" />}
    </header>
  );
}
