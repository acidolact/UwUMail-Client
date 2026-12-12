import type { IconProps } from "@uwusuite/design";
import type { AppSection } from "@/state/ui";
import { useCalendarsAvailable } from "../calendar/useCalendarData";
import { useContactsAvailable } from "../contacts/useContactsData";
import { MAIL } from "@/components/ui/MailIcon";

/**
 * The sections of the app. Desktop switches them in the foot of the sidebar (SidebarFooter), the
 * phones in their tab bar (MobileShell).
 */
export const SECTIONS: { id: AppSection; icon: IconProps["icon"] }[] = [
  { id: "mail", icon: MAIL.envelope },
  { id: "calendar", icon: MAIL.calendar },
  { id: "contacts", icon: MAIL.book },
];

/** The sections some account offers besides mail. */
export function useAvailableSections(): AppSection[] {
  const { data: calendar = false } = useCalendarsAvailable();
  const { data: contacts = false } = useContactsAvailable();
  return SECTIONS.map((s) => s.id).filter(
    (id) => id === "mail" || (id === "calendar" && calendar) || (id === "contacts" && contacts),
  );
}
