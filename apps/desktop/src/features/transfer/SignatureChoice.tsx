// The signatures of a received transfer, after the sign-ins: every one with its address, ticked only
// where receivedSignatures says so, and saved only by the button. Names, addresses and HTML are the
// other device's text: names and addresses inside a `<bdi>`, the HTML cleaned, nothing of it in the
// query cache, a log or an error.

import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@uwusuite/design";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { backend } from "@/backend/backend";
import { useT } from "@/i18n";
import { queryKeys } from "@/lib/queries";
import { cleanSignatureHtml } from "@/lib/signatures";
import { signaturesChangedHere } from "@/state/accountSync";
import { AsciiDomain } from "./ReceivedMailboxes";
import { ALERT, WARNING } from "./ReceivedPreview";
import type { SignatureStep } from "./ReceivedResult";
import { signatureContents } from "./signatureContents";
import {
  offerSignatures,
  saveReceivedSignatures,
  type SavedSignatures,
  type SignatureOffer,
} from "./receivedSignatures";
import type { ImportDone } from "./TransferReceive";

const ENTRY = "flex flex-col gap-1.5 rounded-2xl border border-line px-3.5 py-2.5 text-[13px]";

/** What a signature is called and which address it is for. */
function Title({ offer }: { offer: SignatureOffer }) {
  const { name, email } = offer.signature;
  return (
    <span className="min-w-0 flex-1 break-all">
      <bdi className="block font-semibold">{name}</bdi>
      <bdi className="block">{email}</bdi>
    </span>
  );
}

/**
 * The signature's HTML as this list shows it: cleaned, and with links that lead nowhere. Without a
 * target there is nothing to follow by the middle button, by dragging or from the menu of a long
 * press. What gets saved keeps its links.
 */
function previewHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${cleanSignatureHtml(html)}</body>`, "text/html");
  for (const link of doc.body.querySelectorAll("[href]")) link.removeAttribute("href");
  return doc.body.innerHTML;
}

/** Lines of the other device's text under a title, each kept apart and none cut off. */
function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="text-muted">
      <p>{title}</p>
      {/* The bar sets the other device's lines apart from the app's own title. */}
      <div className="border-l border-hairline pl-2">
        {lines.map((line, index) => (
          <bdi key={index} className="block wrap-anywhere">
            {line}
          </bdi>
        ))}
      </div>
    </div>
  );
}

interface OfferProps {
  offer: SignatureOffer;
  checked: boolean;
  disabled: boolean;
  onCheck: (checked: boolean) => void;
}

function Offer({ offer, checked, disabled, onCheck }: OfferProps) {
  const { t } = useT();
  const { signature, changes } = offer;
  const { text, links } = signatureContents(signature.html);
  return (
    <li className={ENTRY}>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-pink"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onCheck(event.target.checked)}
        />
        <Title offer={offer} />
      </label>
      <AsciiDomain address={signature.email} />
      {changes && <p className={WARNING}>{t(`transfer.signatureChoice.changes.${changes}`)}</p>}
      <div
        className="relative overflow-auto rounded-xl border border-hairline px-3 py-2 break-words [&_img]:max-w-full [&_p]:m-0"
        // This is the app's own page: nothing in it may leave the app.
        onClick={(event) => event.preventDefault()}
        // Cleaned the way the composer cleans what it inserts, links without a target.
        dangerouslySetInnerHTML={{ __html: previewHtml(signature.html) }}
      />
      <Lines title={t("transfer.signatureChoice.text")} lines={text} />
      <Lines title={t("transfer.signatureChoice.links")} lines={links} />
    </li>
  );
}

interface Props {
  done: ImportDone;
  /** What the result screen hands on. */
  step: SignatureStep;
  /** Leaves the reception: whoever shows it closes its window. */
  onClose: () => void;
}

/** The last step of a reception. Its window already pads it. */
export function SignatureChoice({ done, step, onClose }: Props) {
  const { t } = useT();
  const client = useQueryClient();
  // `done` itself is a new object on every render of the reception; these two stay.
  const { accounts } = done.preview;
  const { result } = done;
  /** Null until the sender addresses are read. */
  const [offers, setOffers] = useState<SignatureOffer[] | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set<number>());
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<SavedSignatures | null>(null);
  const started = useRef(false);
  const top = useRef<HTMLHeadingElement>(null);

  // The step and its outcome take the place of something longer in the same scrolling window.
  useLayoutEffect(() => {
    top.current?.scrollIntoView?.({ block: "start" });
  }, [outcome]);

  useEffect(() => {
    let current = true;
    void backend()
      .listIdentities()
      .then(
        (identities) => identities.map((identity) => identity.email),
        // Only the spelling shown depends on them: saving reads them again and names what it can't save.
        () => [],
      )
      .then((senders) => {
        if (!current) return;
        const { signedIn, sendersBefore } = step;
        const sources = { preview: accounts, imported: result.accounts, signedIn, sendersBefore };
        const made = offerSignatures(result.signatures, sources, senders);
        setOffers(made);
        setTicked(new Set(made.filter((offer) => offer.preticked).map((offer) => offer.index)));
      });
    return () => {
      current = false;
    };
  }, [accounts, result, step]);

  const check = (index: number, checked: boolean) =>
    setTicked((before) => {
      const next = new Set(before);
      if (checked) next.add(index);
      else next.delete(index);
      return next;
    });

  const save = async () => {
    if (offers === null || started.current) return;
    started.current = true;
    setSaving(true);
    const saved = await saveReceivedSignatures(offers, ticked, backend());
    if (saved.saved.length > 0) {
      signaturesChangedHere();
      void client.invalidateQueries({ queryKey: queryKeys.signatures });
    }
    setOutcome(saved);
  };

  return (
    <>
      <h3 ref={top} className="text-[13px] font-semibold">
        {t("transfer.signatureChoice.title")}
      </h3>
      {outcome ? (
        <>
          {outcome.saved.length > 0 && (
            <p role="status" className="text-[13px]">
              {t("transfer.signatureChoice.saved", { saved: outcome.saved.length })}
            </p>
          )}
          {outcome.failed.length > 0 && (
            <div role="alert" className={ALERT}>
              <p>{t("transfer.signatureChoice.failed")}</p>
              <ul className="mt-1.5 flex flex-col gap-1.5">
                {outcome.failed.map((offer) => (
                  <li key={offer.index} className="flex">
                    <Title offer={offer} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Button variant="primary" className="self-start" onClick={onClose}>
            {t("transfer.done")}
          </Button>
        </>
      ) : (
        <>
          <p className="text-[13px] text-muted">{t("transfer.signatureChoice.intro")}</p>
          {offers && (
            <ul className="flex flex-col gap-2">
              {offers.map((offer) => (
                <Offer
                  key={offer.index}
                  offer={offer}
                  checked={ticked.has(offer.index)}
                  disabled={saving}
                  onCheck={(checked) => check(offer.index, checked)}
                />
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={saving || ticked.size === 0} onClick={() => void save()}>
              {t("transfer.signatureChoice.save")}
            </Button>
            <Button disabled={saving} onClick={onClose}>
              {t("transfer.signatureChoice.skip")}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
