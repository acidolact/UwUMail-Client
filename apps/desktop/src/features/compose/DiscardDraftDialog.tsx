import { Button } from "@uwusuite/design";
import { Dialog } from "@/components/ui/Dialog";
import { ArmedButton } from "@/components/ui/ArmedButton";
import { useT } from "@/i18n";

/** Asked before a draft is thrown away: it goes from the server too and can't be brought back. */
export function DiscardDraftDialog({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useT();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("discardDraft.title")}
      width="sm"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <ArmedButton variant="danger" autoFocus onClick={onConfirm}>
            {t("discardDraft.confirm")}
          </ArmedButton>
        </div>
      }
    >
      <p className="text-[14px]">{t("discardDraft.body")}</p>
    </Dialog>
  );
}
