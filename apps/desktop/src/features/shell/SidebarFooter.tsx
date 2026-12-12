import clsx from "clsx";
import { Icon, IconButton } from "@uwusuite/design";
import { MAIL } from "@/components/ui/MailIcon";
import { useT } from "@/i18n";
import { useUi } from "@/state/ui";
import { SECTIONS, useAvailableSections } from "./AppSwitch";

/**
 * The foot of a desktop sidebar (mail, calendar, contacts): a small switch between the sections
 * the mailboxes offer, and the settings button. It takes the place of the rail at the window's
 * left edge. The circle that opens the window at start grows from here.
 */
export function SidebarFooter({ className }: { className?: string }) {
  const { t } = useT();
  const available = useAvailableSections();
  const section = useUi((s) => s.section);
  const setSection = useUi((s) => s.setSection);
  const openSettings = useUi((s) => s.openSettings);
  return (
    <div data-uwu-reveal-origin className={clsx("flex items-center gap-2 pt-1", className)}>
      {available.length > 1 && (
        <div
          role="tablist"
          aria-label={t("nav.apps")}
          className="flex min-w-0 flex-1 gap-0.5 rounded-[7px] bg-[var(--uwu-fill-strong)] p-0.5"
        >
          {SECTIONS.filter(({ id }) => available.includes(id)).map(({ id, icon }) => {
            const label = t(`nav.section.${id}`);
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={label}
                title={label}
                onClick={() => setSection(id)}
                className={clsx(
                  "grid h-6 min-w-0 flex-1 place-items-center rounded-[5px] transition-colors",
                  active ? "bg-surface text-pink shadow-sm" : "text-muted hover:text-ink",
                )}
              >
                <Icon icon={icon} size="sm" />
              </button>
            );
          })}
        </div>
      )}
      <IconButton
        icon={MAIL.gear}
        size="sm"
        label={t("nav.settings")}
        className="ml-auto shrink-0"
        onClick={() => openSettings()}
      />
    </div>
  );
}
