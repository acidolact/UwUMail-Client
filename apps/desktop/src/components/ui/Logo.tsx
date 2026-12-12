import clsx from "clsx";

interface LogoSymbolProps {
  /** Sets the height (`h-11`); the width follows. */
  className?: string;
  title?: string;
  /** Changing this number makes the envelope hop once, e.g. when new mail arrives. */
  hop?: number;
}

/**
 * UwUMail's envelope on its own: a line drawing on the 24 grid, 1.5 wide, in the text color
 * (`currentColor`), the same as the icons beside it. Used on the About page, the update hint, the
 * swipe gesture and the flying envelope of the "sent" toast. The same drawing as
 * brand/uwumail-symbol-mono.svg; the app icon is the same envelope in white on a blue tile.
 */
export function LogoSymbol({ className, title, hop = 0 }: LogoSymbolProps) {
  return (
    <span key={hop} className={clsx("nyu-logo inline-flex aspect-[21/16]", hop > 0 && "nyu-logo-hop", className)}>
      <svg
        viewBox="1.5 4 21 16"
        className="size-full"
        role={title ? "img" : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <rect x="2.5" y="5" width="19" height="14" rx="3.5" />
        <path d="M3.2 8.2l7.2 5.1a2.8 2.8 0 0 0 3.2 0l7.2-5.1" />
      </svg>
    </span>
  );
}

/** The word "UwUMail" in one color (the text color), bold, tracking -0.02em. */
export function BrandName({ className }: { className?: string }) {
  return <span className={clsx("font-bold tracking-[-0.02em]", className)}>UwUMail</span>;
}

/** The envelope and the word, both in the text color. */
export function AppWordmark({ className, hop }: { className?: string; hop?: number }) {
  return (
    <span className={clsx("inline-flex items-center gap-2", className)}>
      <LogoSymbol className="h-[1em]" hop={hop} />
      <BrandName />
    </span>
  );
}
