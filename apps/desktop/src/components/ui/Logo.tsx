import clsx from "clsx";
import { Wordmark } from "@uwusuite/design";

interface LogoSymbolProps {
  /** Sets the height (`h-11`); the width follows. */
  className?: string;
  title?: string;
  /** Changing this number makes the envelope hop once, e.g. when new mail arrives. */
  hop?: number;
}

/**
 * UwUMail's envelope on its own: the update hint, the About page, the swipe and pull gestures, the
 * flying envelope of the "sent" toast. The same drawing as brand/uwumail-envelope.svg and the
 * Android icon; its colors are fixed artwork.
 */
export function LogoSymbol({ className, title, hop = 0 }: LogoSymbolProps) {
  return (
    <span key={hop} className={clsx("nyu-logo inline-flex aspect-[50/38]", hop > 0 && "nyu-logo-hop", className)}>
      <svg
        viewBox="29 35 50 38"
        className="size-full"
        role={title ? "img" : undefined}
        aria-label={title}
        aria-hidden={title ? undefined : true}
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <rect x="31" y="37" width="46" height="34" rx="8" fill="#FF6FA6" />
        <path d="M31 45A8 8 0 0 1 39 37H69A8 8 0 0 1 77 45L57 57.5Q54 59.5 51 57.5Z" fill="#FFB8D3" />
        <g fill="none" stroke="#4B1D3F" strokeWidth="3">
          <rect x="31" y="37" width="46" height="34" rx="8" />
          <path d="M32.5 45.5L51 57.5Q54 59.5 57 57.5L75.5 45.5" />
        </g>
      </svg>
    </span>
  );
}

/** The envelope next to the package's wordmark, which would otherwise draw the cat there. */
export function AppWordmark({ className, hop }: { className?: string; hop?: number }) {
  return (
    <span className={clsx("inline-flex items-center gap-2", className)}>
      <LogoSymbol className="h-[1em]" hop={hop} />
      <Wordmark product="Mail" className="uwu-brand" />
    </span>
  );
}
