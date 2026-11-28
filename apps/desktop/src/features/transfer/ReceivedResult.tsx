// What an import left behind, and the sign-ins to the transfer's mailboxes that the import doesn't
// add. A sign-in starts only by hand, with its servers in sight. Names and addresses are the other
// device's text: each inside a `<bdi>`, never in a log or an error.

import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@uwusuite/design";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Account, TransferAccountPreview } from "@/backend/types";
import { useT } from "@/i18n";
import { useBackLayer } from "@/lib/backStack";
import { queryKeys } from "@/lib/queries";
import { useSettings } from "@/state/settings";
import { AccountSetup } from "../accounts/AccountSetup";
import { addReceivedAliases, type ReceivedAliases } from "./receivedAliases";
import { AsciiDomain, LoginNames, OtherSite, Servers } from "./ReceivedMailboxes";
import { WARNING } from "./ReceivedPreview";
import type { ImportDone } from "./TransferReceive";

const ENTRY = "flex flex-col gap-1.5 rounded-2xl border border-line px-3.5 py-2.5 text-[13px]";

/** A mailbox added by signing in, with the aliases that were added to it. */
export interface SignedIn {
  email: string;
  aliases: string[];
}

/** What the signature step needs beside the import's result. */
export interface SignatureStep {
  signedIn: SignedIn[];
  /** The addresses this device could send from just before the import. */
  sendersBefore: string[];
}

/** A sign-in that worked; `aliases` is null while they are being added. */
interface Added {
  email: string;
  aliases: ReceivedAliases | null;
}

function Title({ name, email }: { name: string; email: string }) {
  return (
    <div className="break-all">
      <bdi className="block font-semibold">{name}</bdi>
      {name !== email && <bdi className="block">{email}</bdi>}
      <AsciiDomain address={email} />
    </div>
  );
}

function NotAdded({ aliases }: { aliases: string[] }) {
  const { t } = useT();
  if (aliases.length === 0) return null;
  return (
    <div className={WARNING}>
      <p>{t("transfer.result.aliasesNotAdded")}</p>
      <ul>
        {aliases.map((alias, index) => (
          <li key={index} className="break-all">
            <bdi>{alias}</bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SignInProps {
  mailbox: TransferAccountPreview;
  onDone: (account: Account) => void;
  onBack: () => void;
}

/** The app's own form for a new mailbox, filled with what the transfer says about this one. */
function SignIn({ mailbox, onDone, onBack }: SignInProps) {
  const { t } = useT();
  const { name, email, displayName, color, protocol, business, auth, username, imap, smtp, jmapUrl } = mailbox;
  const top = useRef<HTMLDivElement>(null);
  // The form takes the result's place in the same scrolling window, which may be far down.
  useLayoutEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, []);
  return (
    <AccountSetup
      preset={{
        email,
        displayName,
        accountName: name,
        color,
        protocol,
        workspace: business ? "business" : "private",
        settings: {
          email,
          imap,
          smtp,
          username,
          oauth: auth === "password" ? undefined : auth,
          jmap: jmapUrl ?? undefined,
          // Nothing was looked up.
          source: "guess",
        },
        header: (servers) => (
          <div ref={top} className="flex flex-col gap-2 text-[13px]">
            <Title name={name} email={email} />
            <LoginNames account={mailbox} />
            <p className="text-muted">{t("transfer.result.checkServers")}</p>
            <Servers account={{ ...servers, hasPassword: false }} />
            {servers.auth === "password" && mailbox.otherSite === true && <OtherSite />}
            {servers.auth === "password" && <p className="text-muted">{t("transfer.preview.otherAddresses")}</p>}
          </div>
        ),
      }}
      onDone={onDone}
      footer={<Button onClick={onBack}>{t("transfer.result.back")}</Button>}
    />
  );
}

interface Props {
  done: ImportDone;
  /** Leaves the reception: whoever shows it closes its window. */
  onClose: () => void;
  /** Goes on to the signatures. No sign-in is offered after that, so show something else then. */
  onSignatures?: (step: SignatureStep) => void;
}

/** The result of an import. Its window already pads it. */
export function ReceivedResult({ done, onClose, onSignatures }: Props) {
  const { t } = useT();
  const client = useQueryClient();
  const { preview, result, sendersBefore } = done;
  /** The position in the preview of the mailbox whose sign-in is open. */
  const [signing, setSigning] = useState<number | null>(null);
  /** By the mailbox's position in the preview. */
  const [added, setAdded] = useState<Record<number, Added>>({});
  const back = () => setSigning(null);
  useBackLayer(signing !== null, back);

  useEffect(() => {
    for (const { state, business, accountId } of result.accounts) {
      if (state === "added" && business && accountId) {
        useSettings.getState().setAccountWorkspace(accountId, "business");
      }
    }
  }, [result]);

  // Also runs for a form that was left while its sign-in was still on the way.
  const signedInTo = async (index: number, mailbox: TransferAccountPreview, account: Account) => {
    setSigning((current) => (current === index ? null : current));
    setAdded((current) => ({ ...current, [index]: { email: account.email, aliases: null } }));
    // With workspaces on, the form has already applied what was picked there.
    const settings = useSettings.getState();
    if (mailbox.business && !settings.workspaces) settings.setAccountWorkspace(account.id, "business");
    const aliases = await addReceivedAliases(account.id, mailbox.aliases);
    setAdded((current) => ({ ...current, [index]: { email: account.email, aliases } }));
    void client.invalidateQueries({ queryKey: queryKeys.identities });
  };

  const open = signing === null ? undefined : preview.accounts[signing];
  if (signing !== null && open) {
    return (
      <SignIn
        key={signing}
        mailbox={open}
        onDone={(account) => void signedInTo(signing, open, account)}
        onBack={back}
      />
    );
  }

  const imported = result.accounts.filter(({ state }) => state !== "needsSignIn");
  const needSignIn = preview.accounts.flatMap((mailbox, index) => {
    const state = result.accounts.find((entry) => entry.index === index)?.state ?? mailbox.state;
    return state === "needsSignIn" ? [{ mailbox, index }] : [];
  });
  const working = Object.values(added).some(({ aliases }) => aliases === null);
  const signatures = onSignatures !== undefined && result.signatures.length > 0;

  const toSignatures = () => {
    const signedIn = needSignIn.flatMap(({ index }) => {
      const entry = added[index];
      return entry?.aliases ? [{ email: entry.email, aliases: entry.aliases.added }] : [];
    });
    onSignatures?.({ signedIn, sendersBefore });
  };

  return (
    <>
      <p role="status" className="text-[13px] font-semibold">
        {t("transfer.result.finished")}
      </p>
      {imported.length === 0 && needSignIn.length === 0 && (
        <p className="text-[13px] text-muted">{t("transfer.result.none")}</p>
      )}
      {imported.length > 0 && (
        <ul className="flex flex-col gap-2">
          {imported.map(({ index, email, state, skippedAliases }) => (
            <li key={index} className={ENTRY}>
              <Title name={preview.accounts[index]?.name ?? email} email={email} />
              <p className="text-muted">{t(`transfer.result.state.${state}`)}</p>
              <NotAdded aliases={skippedAliases} />
            </li>
          ))}
        </ul>
      )}
      {needSignIn.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-[13px] font-semibold">{t("transfer.result.needsSignIn")}</h3>
          <ul className="flex flex-col gap-2">
            {needSignIn.map(({ mailbox, index }) => {
              const entry = added[index];
              return (
                <li key={index} className={ENTRY}>
                  <Title name={mailbox.name} email={mailbox.email} />
                  {entry ? (
                    <>
                      <p role="status" className="text-muted">
                        {t(entry.aliases ? "transfer.result.signedIn" : "transfer.result.settingUp")}
                      </p>
                      {entry.aliases && <NotAdded aliases={entry.aliases.notAdded} />}
                    </>
                  ) : (
                    <Button className="self-start" onClick={() => setSigning(index)}>
                      {t("transfer.result.signIn")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {needSignIn.some(({ index }) => !added[index]) && (
            <p className="text-[13px] text-muted">{t("transfer.result.onlyHere")}</p>
          )}
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        {signatures && (
          <Button variant="primary" disabled={working} onClick={toSignatures}>
            {t("transfer.result.toSignatures")}
          </Button>
        )}
        <Button variant={signatures ? "secondary" : "primary"} disabled={working} onClick={onClose}>
          {t("transfer.done")}
        </Button>
      </div>
    </>
  );
}
