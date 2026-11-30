/**
 * The accent colours the app comes in. `<html data-accent>` picks one, styles/accents.css holds
 * their values; "pink" is @uwusuite/design's own and has no rules there.
 */
export const ACCENTS = ["neutral", "blue", "teal", "violet", "pink"] as const;
export type Accent = (typeof ACCENTS)[number];

export const DEFAULT_ACCENT: Accent = "neutral";

export function isAccent(value: unknown): value is Accent {
  return (ACCENTS as readonly unknown[]).includes(value);
}
