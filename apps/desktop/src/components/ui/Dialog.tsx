import { Dialog as SuiteDialog, type DialogProps } from "@uwusuite/design";
import { useBackLayer } from "@/lib/backStack";
import { useIsPhone } from "@/lib/device";
import { useAppLock } from "@/state/lock";

interface Props extends Omit<DialogProps, "held"> {
  /**
   * False for a dialog whose owner already puts its own layer on the back stack (the transfer
   * windows), so that going back never needs two steps.
   */
  backLayer?: boolean;
}

/**
 * The package's Dialog, waiting while the app lock covers the window (a modal <dialog> would sit
 * above the lock). Escape in a dialog opened from another closes only that one; the package does
 * that itself. On a phone an open dialog is a layer of Android's back stack: going back closes it.
 */
export function Dialog({ backLayer = true, ...props }: Props) {
  const locked = useAppLock((s) => s.locked);
  const phone = useIsPhone();
  useBackLayer(backLayer && phone && props.open && !locked, props.onClose);
  return <SuiteDialog {...props} held={locked} />;
}
