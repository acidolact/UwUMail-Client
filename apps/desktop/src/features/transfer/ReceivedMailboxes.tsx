// The mailboxes of a received transfer, before its import: what becomes of each and which servers its
// password goes to. Names, addresses, hosts and URLs are the other device's text: each inside a
// `<bdi>`, never in a log or an error.

import type { ServerSettings, TransferAccountPreview } from "@/backend/types";
import { useT } from "@/i18n";
import { domainOf } from "@/lib/internalOnly";

const WARNING = "rounded-xl bg-warning-tint px-3 py-2 text-warning-ink";

const NOT_ASCII = /[^ -~]/;
const PROVIDERS = { microsoft: "Microsoft", google: "Google" } as const;

/** Letters that look alike can hide in a domain outside ASCII: its `xn--…` form tells them apart. */
export function AsciiDomain({ address }: { address: string }) {
  const { t } = useT();
  // What follows the last "@", or all of an entry without one.
  const domain = address.slice(address.lastIndexOf("@") + 1);
  if (!NOT_ASCII.test(domain)) return null;
  const ascii = domainOf(`x@${domain}`);
  return (
    <p className="text-[12.5px] break-all text-warning-ink">
      {ascii && !NOT_ASCII.test(ascii) ? (
        <>
          {t("transfer.preview.asciiDomain")} <bdi className="font-mono font-bold">{ascii}</bdi>
        </>
      ) : (
        t("transfer.preview.foreignDomain")
      )}
    </p>
  );
}

/** One server of a mailbox, shown in full. A JMAP mailbox may come without it. */
function Server({ kind, server }: { kind: "IMAP" | "SMTP"; server: ServerSettings }) {
  const { t } = useT();
  if (!server.host) return null;
  return (
    <li>
      <p className="break-all">
        {kind} <bdi className="font-mono font-bold">{server.host}</bdi>
      </p>
      <p className="text-muted">
        {t("transfer.preview.port", { port: server.port })} · {t(`security.${server.security}`)}
      </p>
      {server.security === "none" && <p className={WARNING}>{t("transfer.preview.insecure")}</p>}
    </li>
  );
}

/** The servers aren't on the site of the address or user name: a hoster's, or somebody else's. */
export function OtherSite() {
  const { t } = useT();
  return <p className={WARNING}>{t("transfer.preview.otherSite")}</p>;
}

type Names = Pick<TransferAccountPreview, "email" | "displayName" | "username">;

/** The name mail goes out with and the user name for signing in, a user name like the address left out. */
export function LoginNames({ account }: { account: Names }) {
  const { t } = useT();
  const { email, displayName, username } = account;
  return (
    <>
      {displayName && (
        <p className="break-all">
          {t("transfer.preview.displayName")} <bdi className="font-semibold">{displayName}</bdi>
        </p>
      )}
      {username && username !== email && (
        <>
          <p className="break-all">
            {t("transfer.preview.username")} <bdi className="font-mono font-semibold">{username}</bdi>
          </p>
          {username.includes("@") && <AsciiDomain address={username} />}
        </>
      )}
    </>
  );
}

type SignInTarget = Pick<TransferAccountPreview, "auth" | "hasPassword" | "imap" | "smtp" | "jmapUrl">;

/** Where signing in to a mailbox of the transfer leads, its password with it. */
export function Servers({ account }: { account: SignInTarget }) {
  const { t } = useT();
  const { auth, hasPassword, imap, smtp, jmapUrl } = account;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-hairline px-3 py-2">
      <p className="font-semibold">
        {auth === "password"
          ? t(hasPassword ? "transfer.preview.passwordTo" : "transfer.preview.typedTo")
          : t("transfer.preview.signInTo", { provider: PROVIDERS[auth] })}
      </p>
      <ul className="flex flex-col gap-1.5">
        {jmapUrl !== null && (
          <li className="break-all">
            JMAP <bdi className="font-mono font-bold">{jmapUrl}</bdi>
          </li>
        )}
        <Server kind="IMAP" server={imap} />
        <Server kind="SMTP" server={smtp} />
      </ul>
    </div>
  );
}

interface MailboxProps {
  account: TransferAccountPreview;
  checked: boolean;
  disabled: boolean;
  onCheck: (checked: boolean) => void;
}

/** One mailbox of the transfer; only a new one can be chosen. */
function Mailbox({ account, checked, disabled, onCheck }: MailboxProps) {
  const { t } = useT();
  const { state, name, email, hasPassword, aliases } = account;
  const title = (
    <span className="min-w-0 flex-1 break-all">
      <bdi className="block font-semibold">{name}</bdi>
      {name !== email && <bdi className="block">{email}</bdi>}
    </span>
  );
  return (
    <li className="flex flex-col gap-1.5 rounded-2xl border border-line px-3.5 py-2.5 text-[13px]">
      {state === "new" ? (
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-pink"
            checked={checked}
            disabled={disabled}
            onChange={(event) => onCheck(event.target.checked)}
          />
          {title}
        </label>
      ) : (
        title
      )}
      <AsciiDomain address={email} />
      <p className="text-muted">{t(`transfer.preview.state.${state}`)}</p>
      <p className="text-muted">{t(hasPassword ? "transfer.preview.hasPassword" : "transfer.preview.noPassword")}</p>
      {(state === "new" || state === "needsSignIn") && (
        <>
          <LoginNames account={account} />
          <Servers account={account} />
          {account.otherSite === true && <OtherSite />}
        </>
      )}
      {aliases.length > 0 && (
        <>
          <p className="font-semibold">{t("transfer.preview.aliases")}</p>
          <ul className="flex flex-col gap-1">
            {aliases.map((alias, index) => (
              <li key={index} className="break-all">
                <bdi>{alias.email}</bdi>
                {alias.skipped && <span className="text-muted"> · {t("transfer.preview.skipped")}</span>}
                <AsciiDomain address={alias.email} />
              </li>
            ))}
          </ul>
        </>
      )}
    </li>
  );
}

interface Props {
  accounts: TransferAccountPreview[];
  /** Positions of the new mailboxes the person doesn't want. */
  unchecked: number[];
  disabled: boolean;
  onCheck: (index: number, checked: boolean) => void;
}

/** Every mailbox of the transfer, in its order: a position here is the one the import takes. */
export function ReceivedMailboxes({ accounts, unchecked, disabled, onCheck }: Props) {
  const { t } = useT();
  return (
    <section className="flex flex-col gap-2">
      <p className="text-[13px] font-semibold">{t("transfer.preview.check")}</p>
      <ul className="flex flex-col gap-2">
        {accounts.map((account, index) => (
          <Mailbox
            key={index}
            account={account}
            checked={!unchecked.includes(index)}
            disabled={disabled}
            onCheck={(checked) => onCheck(index, checked)}
          />
        ))}
      </ul>
    </section>
  );
}
