import { Button, Toggle } from "@uwusuite/design";
import clsx from "clsx";
import { useState } from "react";
import { backend } from "@/backend/backend";
import {
  type AssistLabelLogEntry,
  DEVICE_ASSIST_SCOPE,
  type LabelRun,
  type LabelRunLabel,
  type LabelSource,
} from "@/backend/types";
import { useT } from "@/i18n";
import { formatAddress, formatFullDate } from "@/lib/format";
import { useAccounts } from "@/lib/queries";
import { toast } from "@/state/toasts";
import { useUi } from "@/state/ui";
import { chipStyle, labelReason } from "../assist/labels";
import { Section } from "../assist/settings/common";
import {
  AssistForAccount,
  assistErrorText,
  providerLabel,
  useAssistLabels,
  useLabelLogList,
  useLabelRuns,
} from "../assist/useAssist";
import { MAIL } from "@/components/ui/MailIcon";

const SOURCES: readonly LabelSource[] = ["ai", "rule", "sender", "detector", "classifier", "similar"];

/** The kinds of error the journal names and their texts under `labels.journal.error`; any other is `other`. */
const ERRORS = new Map([
  ["assistUnavailable", "unavailable"],
  ["overQuota", "overQuota"],
  ["providerFailed", "providerFailed"],
  ["notFound", "notFound"],
  ["not_found", "notFound"],
  ["forbidden", "forbidden"],
  ["consentRequired", "consent"],
  ["consent_required", "consent"],
  ["invalidArguments", "invalid"],
  ["invalidProperties", "invalid"],
  ["invalid_input", "invalid"],
  ["serverFail", "serverFail"],
  ["cancelled", "cancelled"],
  ["connection_failed", "connection"],
  ["auth_failed", "signIn"],
  ["sign_in_again", "signIn"],
  ["not_supported", "notSupported"],
]);

/** How many of the newest label log entries are read, for why the journal's labels went on. */
const REASONS = 500;

/**
 * The journal of the labels on this device, newest first: when, which mail, who, what came of it,
 * and undo. Must sit in the device's assistant scope, whose label log says why. With
 * `hideWhenEmpty` nothing shows until there is an entry or an error.
 */
export function LabelJournal({ hideWhenEmpty = false }: { hideWhenEmpty?: boolean }) {
  const { t } = useT();
  const [failedOnly, setFailedOnly] = useState(false);
  const { data, isPending, isError, hasNextPage, isFetching, isFetchingNextPage, fetchNextPage, refetch } =
    useLabelRuns(failedOnly);
  const { data: log = [] } = useLabelLogList(REASONS);
  const { data: accounts = [] } = useAccounts();
  const runs = data?.pages.flatMap((page) => page.entries) ?? [];
  const reasons = new Map(log.map((entry) => [entry.id, entry]));

  if (hideWhenEmpty && !failedOnly && !isError && runs.length === 0) return null;

  return (
    <Section title={t("labels.journal.title")} description={t("labels.journal.description")}>
      <Toggle label={t("labels.journal.failedOnly")} checked={failedOnly} onChange={setFailedOnly} />
      {isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-[13px] text-danger-ink">
            {t("labels.journal.loadError")}
          </p>
          <Button size="sm" variant="ghost" busy={isFetching} onClick={() => void refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
      {isPending && !isError && <p className="text-[13px] text-muted">{t("labels.journal.loading")}</p>}
      {!isPending && !isError && runs.length === 0 && (
        <p className="text-[13px] text-muted">{t(failedOnly ? "labels.journal.noFailures" : "labels.log.empty")}</p>
      )}
      {runs.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {runs.map((run) => (
            <JournalRun
              key={run.id}
              run={run}
              mailbox={
                accounts.length > 1 ? accounts.find((account) => account.id === run.accountId)?.email : undefined
              }
              reasons={reasons}
            />
          ))}
        </ul>
      )}
      {hasNextPage && (
        // Off while anything loads: asking now would call a reload of the loaded pages off.
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          busy={isFetchingNextPage}
          disabled={isFetching}
          onClick={() => void fetchNextPage()}
        >
          {t("labels.log.more")}
        </Button>
      )}
    </Section>
  );
}

/** One entry: a pass over one mail, or a label from the log that no pass names. */
function JournalRun({
  run,
  mailbox,
  reasons,
}: {
  run: LabelRun;
  /** The mailbox's address, where there is more than one. */
  mailbox: string | undefined;
  reasons: ReadonlyMap<string, AssistLabelLogEntry>;
}) {
  const { t, i18n } = useT();
  const closeSettings = useUi((s) => s.closeSettings);
  const selectThread = useUi((s) => s.selectThread);
  // Without a thread the mail is no longer stored.
  const stored = run.threadId !== null;
  const who = run.providerName ? providerLabel({ providerName: run.providerName, model: run.model }) : null;
  // Says that a model was asked, never that the mail was sent: a failed request may not have left.
  let model: string | null = null;
  if (run.via) model = who ? t(`labels.journal.via.${run.via}`, { who }) : t(`labels.journal.via.${run.via}Unnamed`);
  else if (who) model = t("labels.journal.via.logged", { who });

  return (
    <li className="flex flex-col gap-1 rounded-xl bg-canvas px-3 py-2">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold break-words">
            {stored ? run.subject || t("reader.noSubject") : t("labels.journal.mailGone")}
          </p>
          <p className="text-[12px] break-words text-muted">
            {[run.from && formatAddress(run.from), mailbox].filter(Boolean).join(" · ")}
          </p>
        </div>
        {stored && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              closeSettings();
              selectThread(`m:${run.messageId}`);
            }}
          >
            {t("labels.log.open")}
          </Button>
        )}
      </div>
      <p className="text-[11px] text-faint">
        {[formatFullDate(run.createdAt, i18n.language), run.trigger && t(`labels.journal.trigger.${run.trigger}`)]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p className={clsx("text-[12.5px] font-semibold", run.outcome === "failed" && "text-danger-ink")}>
        {t(`labels.journal.outcome.${run.outcome}`)}
      </p>
      {run.labels.length > 0 && (
        // A server's pass names ids only: the labels of the mailbox's scope know their names.
        <AssistForAccount accountId={run.accountId}>
          <ul className="flex flex-col gap-1">
            {run.labels.map((label) => (
              <JournalLabel
                key={label.id}
                label={label}
                stored={stored}
                entry={label.logId ? reasons.get(label.logId) : undefined}
              />
            ))}
          </ul>
        </AssistForAccount>
      )}
      {run.error && (
        <p className="text-[12.5px] text-danger-ink">
          {t("labels.journal.errorLine", {
            error: t(`labels.journal.error.${ERRORS.get(run.error) ?? "other"}`),
          })}
        </p>
      )}
      {run.skipped && <p className="text-[12.5px] text-muted">{t(`labels.journal.skipped.${run.skipped}`)}</p>}
      {model && <p className="text-[11px] break-words text-faint">{model}</p>}
    </li>
  );
}

/**
 * A label a pass set: its name, what put it on and why, and undo where the label log knows it and
 * the mail is still stored.
 */
function JournalLabel({
  label,
  stored,
  entry,
}: {
  label: LabelRunLabel;
  stored: boolean;
  entry: AssistLabelLogEntry | undefined;
}) {
  const { t } = useT();
  const { data: labels = [] } = useAssistLabels();
  const [busy, setBusy] = useState(false);
  const current = labels.find((each) => each.id === label.id);
  const name = label.name ?? current?.name ?? t("labels.journal.unknownLabel");
  const source = label.source && SOURCES.includes(label.source) ? label.source : null;
  // A mail no longer stored has nothing to take off, yet the engine would answer that it did.
  const logId = stored && !label.undone ? label.logId : null;

  const undo = (id: string) => {
    setBusy(true);
    backend()
      .undoAssistLabels(DEVICE_ASSIST_SCOPE, [id])
      .then(() => toast(t("assist.labels.undone", { name }), "success"))
      .catch((error: unknown) => toast(assistErrorText(error), "error"))
      .finally(() => setBusy(false));
  };

  return (
    <li className="flex items-start gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex flex-wrap items-center gap-1.5">
          <span
            style={chipStyle(current?.color ?? null)}
            className="inline-flex h-5 items-center rounded-full border border-line px-2 text-[11px] font-semibold"
          >
            {name}
          </span>
          {source && (
            <span className="text-[11px] font-bold tracking-wide text-muted uppercase">
              {t(`labels.source.${source}`)}
            </span>
          )}
          {label.undone && <span className="text-[11px] text-faint">{t("labels.log.undone")}</span>}
        </p>
        {entry && <p className="text-[12.5px] break-words">{labelReason(entry, t)}</p>}
      </div>
      {logId && (
        <Button size="sm" icon={MAIL.undo} busy={busy} onClick={() => undo(logId)}>
          {t("assist.labels.undo")}
        </Button>
      )}
    </li>
  );
}
