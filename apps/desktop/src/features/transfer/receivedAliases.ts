// The aliases of a mailbox that was added by signing in: the import didn't add it, so they are
// added here. The addresses are the other device's text: never in a log or an error.

import { backend } from "@/backend/backend";
import type { TransferAliasPreview } from "@/backend/types";
import { domainOf } from "@/lib/internalOnly";

/** Which aliases became sender addresses of the mailbox and which didn't. */
export interface ReceivedAliases {
  added: string[];
  notAdded: string[];
}

/** An address as it is compared: without regard to case, a domain outside ASCII as its `xn--…` form. */
function addressKey(address: string): string {
  const bare = address.trim();
  const domain = domainOf(bare);
  return domain === null ? bare.toLowerCase() : `${bare.slice(0, bare.lastIndexOf("@")).toLowerCase()}@${domain}`;
}

/** The sender addresses here, or null when they can't be read. */
async function addressesHere(): Promise<Set<string> | null> {
  try {
    return new Set((await backend().listIdentities()).map((identity) => addressKey(identity.email)));
  } catch {
    return null;
  }
}

/**
 * Adds the aliases the preview didn't mark as skipped to the new mailbox. The mark is as old as the
 * preview, so an address that is a sender here by now is left out too, and so is every alias when
 * the senders can't be read. One that fails doesn't stop the others. Never rejects.
 */
export async function addReceivedAliases(
  accountId: string,
  aliases: readonly TransferAliasPreview[],
): Promise<ReceivedAliases> {
  const outcome: ReceivedAliases = { added: [], notAdded: [] };
  if (aliases.length === 0) return outcome;
  const taken = await addressesHere();
  for (const { email, name, skipped } of aliases) {
    if (skipped || taken === null || taken.has(addressKey(email))) {
      outcome.notAdded.push(email);
      continue;
    }
    try {
      const identity = await backend().addIdentity(accountId, email, name);
      taken.add(addressKey(identity.email));
      outcome.added.push(identity.email);
    } catch {
      outcome.notAdded.push(email);
    }
  }
  return outcome;
}
