// The ways into receiving a transfer and the one window they open. The window sits at the root of
// the app (App), so it stays when the screen under it is replaced: a phone turned sideways swaps the
// whole mail shell with its settings.

import { useQueryClient } from "@tanstack/react-query";
import { Button, ICONS } from "@uwusuite/design";
import { create } from "zustand";
import { backend } from "@/backend/backend";
import { nativeAndroid } from "@/backend/mobile";
import { Dialog } from "@/components/ui/Dialog";
import { useT } from "@/i18n";
import { useBackLayer } from "@/lib/backStack";
import { useSettings } from "@/state/settings";
import { Row } from "../settings/Row";
import { TransferReception } from "./TransferReception";
import { TRANSFER_ENABLED } from "./TransferScreen";

/**
 * Whether the reception window is open, and whether the last reception of the first start ended
 * without a mailbox.
 */
export const useReceiveWindow = create(() => ({ open: false, noMailbox: false }));

const show = () => useReceiveWindow.setState({ open: true, noMailbox: false });
const close = () => useReceiveWindow.setState({ open: false });

/** Whether this app offers to receive a transfer: only the Android app has the scanner. */
const offered = () => TRANSFER_ENABLED && nativeAndroid;

/**
 * Settings → Accounts and the first start: the way into the window. Nothing where it isn't offered.
 * On the first start it also says that a reception ended without a mailbox, in the page itself: a
 * phone shows no toast before the mail is there.
 */
export function TransferReceiveEntry() {
  const { t } = useT();
  const firstStart = useSettings((state) => !state.onboarded);
  const noMailbox = useReceiveWindow((state) => state.noMailbox);
  if (!offered()) return null;
  return (
    <Row label={t("transfer.receive.title")} description={t("transfer.receive.desc")}>
      <Button icon={ICONS.qrCode} className="self-start" onClick={show}>
        {t("transfer.receive.begin")}
      </Button>
      {firstStart && noMailbox && (
        <p role="alert" className="text-[13px] text-danger-ink">
          {t("transfer.receive.noMailbox")}
        </p>
      )}
    </Row>
  );
}

/**
 * The reception window. Closing it, by its button or by going back, gives the transfer up. When a
 * reception ends during the first start, that ends too, but only with a mailbox: a transfer can end
 * without one added, and then the first start goes on asking for one.
 */
export function TransferReceiveWindow() {
  const { t } = useT();
  const client = useQueryClient();
  const open = useReceiveWindow((state) => state.open);
  const dismiss = () => {
    close();
    // An import may have added mailboxes: lists read before it are stale, and nothing on the first
    // start listens for changes.
    if (!useSettings.getState().onboarded) void client.invalidateQueries();
  };
  useBackLayer(open, dismiss);
  if (!offered()) return null;

  const endFirstStart = async () => {
    const accounts = await backend()
      .listAccounts()
      .catch(() => []);
    if (accounts.length === 0) {
      useReceiveWindow.setState({ noMailbox: true });
      return;
    }
    useSettings.getState().update({ onboarded: true });
  };
  const finish = () => {
    dismiss();
    if (!useSettings.getState().onboarded) void endFirstStart();
  };

  return (
    <Dialog open={open} onClose={dismiss} backLayer={false} title={t("transfer.receive.title")} width="md">
      <TransferReception onFinished={finish} />
    </Dialog>
  );
}
