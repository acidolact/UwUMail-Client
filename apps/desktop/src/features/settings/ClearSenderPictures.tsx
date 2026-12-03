import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@uwusuite/design";
import { useState } from "react";
import { backend } from "@/backend/backend";
import { useT } from "@/i18n";
import { toast } from "@/state/toasts";

/** "Delete saved pictures": busy while it runs, and a toast says if it failed. */
export function ClearSenderPictures() {
  const { t } = useT();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);

  const clear = () => {
    setBusy(true);
    void backend()
      .clearSenderPictures()
      .then(() => {
        client.removeQueries({ queryKey: ["senderPicture"] });
        toast(t("settings.senderPicturesCleared"), "success");
      })
      .catch(() => toast(t("settings.senderPicturesClearFailed"), "error"))
      .finally(() => setBusy(false));
  };

  return (
    <Button size="sm" variant="ghost" className="self-start" busy={busy} onClick={clear}>
      {t("settings.clearSenderPictures")}
    </Button>
  );
}
