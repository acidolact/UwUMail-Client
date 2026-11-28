// The signatures of a received transfer. Another device's data must not change unnoticed what the
// mailboxes already here send: only a signature for a new address is ticked to begin with, only
// ticked ones are saved, and none takes the place of a default there is.

import type { Backend } from "@/backend/backend";
import type { Signature, TransferAccountPreview, TransferImported } from "@/backend/types";
import { domainOf } from "@/lib/internalOnly";
import { foreignHtml } from "@/lib/safeHtml";

/** A mailbox the person signed in to after the import. */
export interface SignedInMailbox {
  /** The address of the mailbox that was added. */
  email: string;
  /** The aliases `addIdentity` took. */
  aliases: readonly string[];
}

/** Where the addresses that are new on this device come from. */
export interface AddressSources {
  /** The mailboxes of the preview, in its order. */
  preview: readonly Pick<TransferAccountPreview, "aliases">[];
  /** The mailboxes of the import's result. */
  imported: readonly Pick<TransferImported, "index" | "email" | "state" | "skippedAliases">[];
  signedIn: readonly SignedInMailbox[];
  /** The addresses `listIdentities()` had before the import. */
  sendersBefore: readonly string[];
}

/** What a signature is for: one address, every address of a domain, or every domain. */
export type SignatureReach = "address" | "domain" | "allDomains";

/** A received signature as the person is asked about it. */
export interface SignatureOffer {
  /** Its position in the import's signatures. */
  index: number;
  /** The address written like a sender here, the HTML cleaned. */
  signature: Signature;
  /** Whether it is ticked to begin with. */
  preticked: boolean;
  /**
   * What saving an unticked one changes, to be said beside it; `null` for a ticked one.
   * `address`: on this device it replaces the server's and the domain's signature of that address.
   * `domain`, `allDomains`: it can become what every address of the domain (of every domain)
   * without a signature of its own sends with. The marks for new mail and replies prevent neither.
   */
  changes: SignatureReach | null;
}

export type SignatureStore = Pick<Backend, "listIdentities" | "listSignatures" | "saveSignature">;

export interface SavedSignatures {
  saved: SignatureOffer[];
  /** Refused, for example because the address isn't on this device. */
  failed: SignatureOffer[];
}

/**
 * What two spellings of an address, `@domain` or `*` are compared by: without case, the domain as
 * `domainOf` reads it (Unicode and `xn--` are one). Text without a readable domain stays itself.
 */
export function comparedAddress(email: string): string {
  const address = email.trim();
  const at = address.lastIndexOf("@");
  const domain = at < 0 ? null : domainOf(`x@${address.slice(at + 1)}`);
  return domain === null ? address.toLowerCase() : `${address.slice(0, at).toLowerCase()}@${domain}`;
}

/** The addresses the import and the sign-ins brought to this device, as `comparedAddress` has them. */
export function newAddresses({ preview, imported, signedIn, sendersBefore }: AddressSources): Set<string> {
  const added: string[] = [];
  for (const mailbox of imported) {
    if (mailbox.state !== "added") continue;
    const skipped = new Set(mailbox.skippedAliases.map(comparedAddress));
    const aliases = (preview[mailbox.index]?.aliases ?? []).map((alias) => alias.email);
    added.push(mailbox.email, ...aliases.filter((alias) => !skipped.has(comparedAddress(alias))));
  }
  for (const mailbox of signedIn) added.push(mailbox.email, ...mailbox.aliases);
  const found = new Set(added.map(comparedAddress));
  for (const sender of sendersBefore) found.delete(comparedAddress(sender));
  return found;
}

/**
 * The address as a sender here is written, so that `saveSignature` finds it: the two may differ in
 * case or in how the domain is written. Unchanged (but trimmed) when no sender matches.
 */
export function writtenAsSender(email: string, senders: readonly string[]): string {
  const address = email.trim();
  const forDomain = address.startsWith("@");
  const own = forDomain ? senders.map((sender) => sender.slice(sender.lastIndexOf("@"))) : senders;
  const found =
    own.find((each) => each.toLowerCase() === address.toLowerCase()) ??
    own.find((each) => comparedAddress(each) === comparedAddress(address));
  return found ?? address;
}

function reachOf(email: string): SignatureReach {
  const address = email.trim();
  if (address === "*") return "allDomains";
  return address.startsWith("@") ? "domain" : "address";
}

/**
 * Every signature of the import's result, cleaned, with its tick to begin with. `senders` are the
 * addresses `listIdentities()` has now, after the sign-ins.
 */
export function offerSignatures(
  signatures: readonly Signature[],
  sources: AddressSources,
  senders: readonly string[],
): SignatureOffer[] {
  const fresh = newAddresses(sources);
  return signatures.map(({ email, name, html, forNew, forReplies }, index) => {
    const reach = reachOf(email);
    const preticked = reach === "address" && fresh.has(comparedAddress(email));
    return {
      index,
      signature: {
        id: "",
        email: writtenAsSender(email, senders),
        name,
        html: foreignHtml(html),
        forNew,
        forReplies,
      },
      preticked,
      changes: preticked ? null : reach,
    };
  });
}

/** Saves one as a new signature that doesn't become a default where there already is one. */
async function saveAsNew(received: Signature, store: SignatureStore): Promise<void> {
  const senders = (await store.listIdentities()).map((identity) => identity.email);
  const email = writtenAsSender(received.email, senders);
  // Read right before each saving: the one saved before may have taken a mark.
  const there = (await store.listSignatures()).filter(
    (signature) => comparedAddress(signature.email) === comparedAddress(email),
  );
  await store.saveSignature({
    id: "",
    email,
    name: received.name,
    html: foreignHtml(received.html),
    forNew: received.forNew && !there.some((signature) => signature.forNew),
    forReplies: received.forReplies && !there.some((signature) => signature.forReplies),
  });
}

/** Saves the ticked offers one after the other; a refused one doesn't stop the rest. */
export async function saveReceivedSignatures(
  offers: readonly SignatureOffer[],
  ticked: ReadonlySet<number>,
  store: SignatureStore,
): Promise<SavedSignatures> {
  const result: SavedSignatures = { saved: [], failed: [] };
  for (const offer of offers) {
    if (!ticked.has(offer.index)) continue;
    try {
      await saveAsNew(offer.signature, store);
      result.saved.push(offer);
    } catch {
      result.failed.push(offer);
    }
  }
  return result;
}
