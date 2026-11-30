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

/**
 * The dot beside each choice in Settings -> Appearance, by the app's theme: the accent's
 * --uwu-pink-solid. The page only has the variables of the accent in use, so the values are written
 * out here; accent.test.ts compares them with the stylesheets.
 */
export const ACCENT_SWATCHES: Record<Accent, Record<"light" | "dark", string>> = {
  neutral: { light: "#3f434a", dark: "#c9ccd4" },
  blue: { light: "#2c5c9e", dark: "#8ab4f0" },
  teal: { light: "#1a636a", dark: "#74c7cf" },
  violet: { light: "#5a479f", dark: "#b6a6f0" },
  pink: { light: "#e11d74", dark: "#ff7fac" },
};

/**
 * The accent in a mail's frame. The frame can't read the app's variables, so the values are written
 * out here; accent.test.ts compares them with styles/accents.css.
 */
export interface FrameColors {
  /** Links of the mail that bring no colour of their own. */
  link: string;
  /** The bar beside a quote in plain-text mail. */
  quote: string;
  /** The line under a found date and its focus ring. */
  mark: string;
  /** The same colour, see-through, behind a date that is pointed at or focused. */
  markTint: string;
}

/** By accent, then by the look of the frame (not of the app: a mail may stay light in the dark theme). */
export const FRAME_COLORS: Record<Accent, Record<"light" | "dark", FrameColors>> = {
  neutral: {
    light: { link: "#5c5f66", quote: "#dcdee3", mark: "#70737b", markTint: "rgba(112,115,123,.16)" },
    dark: { link: "#b9bdc6", quote: "#3a3d45", mark: "#b9bdc6", markTint: "rgba(185,189,198,.16)" },
  },
  blue: {
    light: { link: "#2c5c9e", quote: "#cfdff4", mark: "#3b6fb6", markTint: "rgba(59,111,182,.16)" },
    dark: { link: "#a9c8f5", quote: "#253a58", mark: "#8ab4f0", markTint: "rgba(138,180,240,.16)" },
  },
  teal: {
    light: { link: "#1a636a", quote: "#c5e4e7", mark: "#22787f", markTint: "rgba(34,120,127,.16)" },
    dark: { link: "#96d6dc", quote: "#1f474e", mark: "#74c7cf", markTint: "rgba(116,199,207,.16)" },
  },
  violet: {
    light: { link: "#5a479f", quote: "#dcd4f1", mark: "#6d58b8", markTint: "rgba(109,88,184,.16)" },
    dark: { link: "#cabef4", quote: "#392e59", mark: "#b6a6f0", markTint: "rgba(182,166,240,.16)" },
  },
  pink: {
    light: { link: "#c8165f", quote: "#ffd0e2", mark: "#ff4d8d", markTint: "rgba(255,77,141,.16)" },
    dark: { link: "#ff9dbf", quote: "#4d2338", mark: "#ff4d8d", markTint: "rgba(255,77,141,.16)" },
  },
};
