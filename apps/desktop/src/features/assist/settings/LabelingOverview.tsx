import { useQuery } from "@tanstack/react-query";
import { Button } from "@uwusuite/design";
import type { ReactNode } from "react";
import { backend } from "@/backend/backend";
import { DEVICE_ASSIST_SCOPE, type AiDestinationState, type AssistSettings } from "@/backend/types";
import { useT } from "@/i18n";
import { queryKeys, useAccounts } from "@/lib/queries";
import { toast } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { confirmAiDestination } from "../consent";
import { assistErrorText, providerLabel, useAssistLabels, useAssistScope } from "../useAssist";
import { Note } from "./common";
import { MAIL } from "@/components/ui/MailIcon";

/** The new mails of a mailbox this device looks at in one go (the engine's `LABELS_AT_ONCE`). */
const MAILS_AT_ONCE = 20;
/** Label requests to a model per day before new mail goes without it (`AUTO_LABELS_PER_DAY`). */
const REQUESTS_A_DAY = 200;

/** Whether a model judges the labels of new mail, and if not, why. */
export type ModelLabelling = "on" | "off" | "unavailable" | "serverDown" | "needsConsent" | "checking" | "unchecked";

/**
 * What the engine will do with new mail as far as a model is concerned. `device` is the scope of
 * this device's mailboxes; only there the app itself asks the model, so only there a missing
 * consent keeps it from being asked. `destination` is undefined while it isn't known.
 */
export function modelLabelling({
  device,
  available,
  settings,
  destination,
  failed,
}: {
  device: boolean;
  available: boolean;
  settings: AssistSettings;
  destination: AiDestinationState | null | undefined;
  failed: boolean;
}): ModelLabelling {
  const server = device ? (settings.serverAssist ?? null) : null;
  if (!available) return server ? "serverDown" : "unavailable";
  if (!settings.autoLabels) return "off";
  // With a chosen server this device's own providers don't matter.
  if (!server && !settings.effective.autoLabels) return "unavailable";
  if (!device) return "on";
  if (failed) return "unchecked";
  if (destination === undefined) return "checking";
  if (destination && !destination.granted) return "needsConsent";
  return "on";
}

/**
 * Settings → Labels: when new mail of this scope is labelled, by what, and why a model is or isn't
 * asked. Changes nothing by itself; the only action that grants something is the consent question.
 */
export function LabelingOverview({ available, settings }: { available: boolean; settings: AssistSettings }) {
  const { t } = useT();
  const device = useAssistScope() === DEVICE_ASSIST_SCOPE;
  const { data: labels } = useAssistLabels();
  const { data: accounts = [] } = useAccounts();
  const dirty = useUi((s) => s.settingsFormDirty);
  const openSettings = useUi((s) => s.openSettings);
  const chosen = device ? (settings.serverAssist ?? null) : null;
  const destination = useQuery({
    // Under the consents' key: granting, revoking and every change of the assistant ask again.
    queryKey: [...queryKeys.assistConsents, "autoLabels", chosen, settings.effective.autoLabels?.providerId ?? null],
    queryFn: () => backend().assistDestination(DEVICE_ASSIST_SCOPE, "autoLabels"),
    enabled: device && available && settings.autoLabels,
  });
  const state = modelLabelling({
    device,
    available,
    settings,
    destination: destination.data,
    failed: destination.isError,
  });
  const nonAi = settings.nonAiLabels;
  const who = chosen
    ? t("labels.how.uwuServer", { server: accounts.find((account) => account.id === chosen)?.email ?? chosen })
    : providerLabel(settings.effective.autoLabels);
  const noLabel = labels !== undefined && !labels.some((label) => label.auto);
  const nothing = !nonAi && state !== "on" && state !== "checking" && state !== "unchecked";
  // Only a provider of this device is given what the ways without AI find; a chosen server reads the mail alone.
  const hinting = device && !chosen && state === "on";
  // A chosen server's destination is named after the mailbox: say that it is that mailbox's server.
  const line = state === "needsConsent" && destination.data?.kind === "uwumailServer" ? "needsConsentServer" : state;

  const allow = () =>
    void confirmAiDestination(DEVICE_ASSIST_SCOPE, ["autoLabels"])
      .then(() => destination.refetch())
      .catch((error: unknown) => toast(assistErrorText(error), "error"));

  return (
    <div
      role="group"
      aria-label={t("labels.how.title")}
      className="flex flex-col gap-2 rounded-2xl bg-canvas px-3.5 py-3"
    >
      <p className="text-[13px] font-semibold">{t("labels.how.title")}</p>
      <dl className="flex flex-col gap-2 text-[12.5px]">
        <Row term={t("labels.how.when")}>
          {device ? t("labels.how.whenDevice", { mails: MAILS_AT_ONCE }) : t("labels.how.whenServer")}
        </Row>
        <Row term={t("labels.how.nonAi")}>
          {nonAi ? t("labels.how.nonAiOn") : t(hinting ? "labels.how.nonAiHint" : "labels.how.nonAiOff")}
        </Row>
        <Row term={t("labels.how.model")}>
          <span>
            {t(`labels.how.state.${line}`, {
              who,
              name: destination.data?.name ?? "",
              host: destination.data?.host ?? "",
            })}
          </span>
          {state === "on" && device && nonAi && <span> {t("labels.how.doubt")}</span>}
          {state === "on" && device && <span> {t("labels.how.limit", { requests: REQUESTS_A_DAY })}</span>}
        </Row>
      </dl>
      {noLabel ? (
        <Note tone="warning">{t("labels.how.noLabel")}</Note>
      ) : (
        nothing && <Note tone="warning">{t("labels.how.nothing")}</Note>
      )}
      <div className="flex flex-wrap gap-1.5">
        {state === "needsConsent" && (
          <Button size="sm" variant="primary" onClick={allow}>
            {t("labels.how.allow")}
          </Button>
        )}
        {/* Switching the section would drop a label being edited, so not while one is open. */}
        <Button
          size="sm"
          variant="ghost"
          icon={MAIL.summary}
          disabled={dirty}
          onClick={() => openSettings("assistant")}
        >
          {t("labels.how.change")}
        </Button>
      </div>
    </div>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-x-3 sm:flex-row">
      <dt className="shrink-0 font-semibold sm:w-28">{term}</dt>
      <dd className="min-w-0 flex-1 break-words text-muted">{children}</dd>
    </div>
  );
}
