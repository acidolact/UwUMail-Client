import { Icon, type IconProps, ICONS } from "@uwusuite/design";
import type { LabelActivity, LabelSource, ThreadSummary } from "@/backend/types";
import { useT } from "@/i18n";
import { labelsOn } from "./labels";
import {
  AssistForAccount,
  providerLabel,
  useAssistLabels,
  useLabelActivity,
  useRowLabelLog,
  useScopeOf,
} from "./useAssist";
import { MAIL } from "@/components/ui/MailIcon";

/** A label put on a mail by itself: which, by whom and when. */
interface Mark {
  labelId: string;
  source: LabelSource;
  providerName: string | null;
  model: string | null;
  createdAt: string;
}

/** Whether a pass or a log entry is about this row: its conversation, or its one mail (`m:<id>`). */
function isAbout(thread: ThreadSummary, threadId: string | null | undefined, messageId: string) {
  return thread.id === threadId || thread.id === `m:${messageId}`;
}

/** What the activity of this device says about one row. */
function rowActivity(all: LabelActivity, thread: ThreadSummary) {
  const mine = (entry: { accountId: string; threadId: string | null; messageId: string }) =>
    thread.accountIds.includes(entry.accountId) && isAbout(thread, entry.threadId, entry.messageId);
  const pending = all.pending.filter(mine);
  const working = pending.some((entry) => entry.state === "working");
  return {
    state: working ? ("working" as const) : pending.length > 0 ? ("waiting" as const) : null,
    // The passes come newest first.
    failedAt: all.failed.find(mine)?.createdAt ?? null,
    marks: all.labelled.filter(mine).flatMap((run) =>
      run.labels.flatMap((label): Mark[] =>
        // A pass a server made for "label recent mail" names no source; its own log does.
        label.source && !label.undone
          ? [
              {
                labelId: label.id,
                source: label.source,
                providerName: run.providerName,
                model: run.model,
                createdAt: run.createdAt,
              },
            ]
          : [],
      ),
    ),
  };
}

/** One icon of a row, saying in its tooltip and accessible name what it stands for. */
function StatusIcon({
  icon,
  text,
  className,
  onClick,
}: {
  icon: IconProps["icon"];
  text: string;
  className: string;
  onClick: (event: React.MouseEvent) => void;
}) {
  return (
    // The row's own button lies below: this sits above it for the tooltip, and passes the click on.
    <span role="img" aria-label={text} title={text} onClick={onClick} className="pointer-events-auto relative flex">
      <Icon icon={icon} size="xs" className={className} />
    </span>
  );
}

/** The icon of a pass that failed. */
function Failed({ onClick }: { onClick: (event: React.MouseEvent) => void }) {
  const { t } = useT();
  return (
    <StatusIcon icon={MAIL.warn} text={t("assist.labels.row.failed")} className="text-warning-ink" onClick={onClick} />
  );
}

/**
 * Who put the row's labels on by themselves, from the journal of this device and the log of the
 * mailbox's server; the failure instead where it is newer than all of that.
 */
function SetBy({
  thread,
  accountId,
  marks,
  failedAt,
  onClick,
}: {
  thread: ThreadSummary;
  accountId: string;
  marks: Mark[];
  failedAt: string | null;
  onClick: (event: React.MouseEvent) => void;
}) {
  const { t } = useT();
  const { data: labels = [] } = useAssistLabels();
  const on = labelsOn(thread.keywords, labels);
  const server = useScopeOf(accountId)?.kind === "server";
  const { data: logged } = useRowLabelLog(server && on.length > 0, (entries) =>
    entries.flatMap((entry): Mark[] =>
      !entry.undone && isAbout(thread, entry.threadId, entry.emailId)
        ? [
            {
              labelId: entry.labelId,
              source: entry.source,
              providerName: entry.providerName,
              model: entry.model,
              createdAt: entry.createdAt,
            },
          ]
        : [],
    ),
  );
  const all = [...marks, ...(logged ?? [])];
  // Per label the row carries, the newest time it was put on by itself.
  const set = on.flatMap((label) => {
    const [mark] = all
      .filter((each) => each.labelId === label.id)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return mark ? [{ label, mark }] : [];
  });
  if (failedAt && set.every(({ mark }) => Date.parse(mark.createdAt) <= Date.parse(failedAt))) {
    return <Failed onClick={onClick} />;
  }
  if (set.length === 0) return null;
  const byAi = set.some(({ mark }) => mark.source === "ai");
  const onlyAi = set.every(({ mark }) => mark.source === "ai");
  const lines = set.map(({ label, mark }) => {
    const who = [
      t(`labels.source.${mark.source}`),
      mark.source === "ai" && mark.providerName
        ? providerLabel({ providerName: mark.providerName, model: mark.model })
        : null,
    ];
    return `${label.name}: ${who.filter(Boolean).join(" · ")}`;
  });
  return (
    <StatusIcon
      icon={byAi ? MAIL.summary : ICONS.automatic}
      text={[onlyAi ? t("assist.labels.byAssistant") : t("labels.chip.automatic"), ...lines].join("\n")}
      className="text-muted"
      onClick={onClick}
    />
  );
}

/**
 * What the labels did with a row of the mail list, as one icon: its mail waits or is being
 * labelled, labelling failed, or who put its labels on. Nothing when there is nothing to say.
 */
export function ThreadLabelStatus({
  thread,
  onClick,
}: {
  thread: ThreadSummary;
  onClick: (event: React.MouseEvent) => void;
}) {
  const { t } = useT();
  const { data } = useLabelActivity((all) => rowActivity(all, thread));
  if (data?.state === "working") {
    return (
      <StatusIcon
        icon={ICONS.loading}
        text={t("assist.labels.row.working")}
        className="animate-spin text-muted motion-reduce:animate-none"
        onClick={onClick}
      />
    );
  }
  if (data?.state === "waiting") {
    return (
      <StatusIcon icon={MAIL.clock} text={t("assist.labels.row.waiting")} className="text-muted" onClick={onClick} />
    );
  }
  const accountId = thread.accountIds[0];
  const failedAt = data?.failedAt ?? null;
  // Without a keyword there is no label to name anyone for.
  if (!accountId || !thread.keywords?.length) return failedAt ? <Failed onClick={onClick} /> : null;
  return (
    <AssistForAccount accountId={accountId}>
      <SetBy thread={thread} accountId={accountId} marks={data?.marks ?? []} failedAt={failedAt} onClick={onClick} />
    </AssistForAccount>
  );
}
