import clsx from "clsx";
import type { ReactNode } from "react";

/**
 * One line of a grouped list, as in macOS Settings: consecutive boxes join into one rounded card on
 * the canvas, hairlines between them, and a gap above the first of a group.
 */
export function RowBox({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      data-row
      className={clsx(
        "border-b border-hairline bg-surface px-4 py-2.5",
        "[&:first-child]:mt-0 [&:not([data-row]+[data-row])]:mt-5 [&:not([data-row]+[data-row])]:rounded-t-lg",
        "[&:not(:has(+[data-row]))]:rounded-b-lg [&:not(:has(+[data-row]))]:border-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** One setting: a label, an optional explanation and its control, the control on the right. */
export function Row({
  label,
  description,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <RowBox className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-[13px] font-medium">{label}</p>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      <div className="flex max-w-full min-w-0 items-center [&>*]:max-w-full">{children}</div>
    </RowBox>
  );
}
