import { describe, expect, it } from "vitest";
import type { Identity, Signature } from "@/backend/types";
import {
  comparedAddress,
  newAddresses,
  offerSignatures,
  saveReceivedSignatures,
  writtenAsSender,
  type AddressSources,
  type SignatureOffer,
  type SignatureStore,
} from "./receivedSignatures";

const NONE: AddressSources = { preview: [], imported: [], signedIn: [], sendersBefore: [] };

function aliases(...emails: string[]) {
  return { aliases: emails.map((email) => ({ email, name: "", skipped: false })) };
}

function signature(email: string, more: Partial<Signature> = {}): Signature {
  return { id: "sig-1", email, name: email, html: "<p>Hallo</p>", forNew: true, forReplies: true, ...more };
}

function offer(index: number, email: string, more: Partial<Signature> = {}): SignatureOffer {
  return { index, signature: signature(email, more), preticked: false, changes: "address" };
}

/** A device that, like the engine, refuses unknown addresses and moves the default marks. */
function device(senders: string[], there: Signature[] = []) {
  const calls: string[] = [];
  const sent: Signature[] = [];
  let stored = [...there];
  const store: SignatureStore = {
    async listIdentities() {
      return senders.map((email): Identity => ({
        id: email,
        accountId: email,
        email,
        name: "",
        primary: true,
        fromServer: false,
      }));
    },
    async listSignatures() {
      calls.push("list");
      return structuredClone(stored);
    },
    async saveSignature(saving) {
      calls.push(`save ${saving.email}`);
      const known =
        saving.email === "*" ||
        senders.some((sender) =>
          saving.email.startsWith("@") ? sender.endsWith(saving.email) : sender === saving.email,
        );
      if (!known) throw new Error("This sender address isn't set up.");
      sent.push(saving);
      const saved = { ...saving, id: `new-${sent.length}` };
      stored = stored.map((old) =>
        old.email.toLowerCase() === saved.email.toLowerCase()
          ? { ...old, forNew: old.forNew && !saved.forNew, forReplies: old.forReplies && !saved.forReplies }
          : old,
      );
      stored.push(saved);
      return saved;
    },
  };
  return { store, calls, sent, stored: () => stored };
}

describe("comparedAddress", () => {
  it("ignores case and how the domain is written", () => {
    expect(comparedAddress(" Miku@Müller.DE ")).toBe("miku@xn--mller-kva.de");
    expect(comparedAddress("miku@xn--mller-kva.de.")).toBe("miku@xn--mller-kva.de");
    expect(comparedAddress("@müller.de")).toBe("@xn--mller-kva.de");
    expect(comparedAddress("*")).toBe("*");
  });

  it("does not read another domain out of odd text", () => {
    expect(comparedAddress("@x <a@example.org>")).toBe("@x <a@example.org>");
    expect(comparedAddress("@a@example.org")).toBe("@a@example.org");
    expect(comparedAddress("Nobody")).toBe("nobody");
  });
});

describe("newAddresses", () => {
  it("takes added mailboxes with the aliases that came along", () => {
    const found = newAddresses({
      ...NONE,
      preview: [aliases("not-chosen@a.test"), aliases("taken@b.test"), aliases("Mini@b.test", "left@b.test")],
      imported: [
        { index: 1, email: "failed@b.test", state: "failed", skippedAliases: [] },
        { index: 2, email: "Added@b.test", state: "added", skippedAliases: ["LEFT@b.test"] },
      ],
    });
    expect([...found]).toEqual(["added@b.test", "mini@b.test"]);
  });

  it("takes nothing of a mailbox that wasn't added", () => {
    const states = ["failed", "exists", "repeated", "needsSignIn"] as const;
    const found = newAddresses({
      ...NONE,
      preview: states.map((state) => aliases(`alias-${state}@a.test`)),
      imported: states.map((state, index) => ({ index, email: `${state}@a.test`, state, skippedAliases: [] })),
    });
    expect(found.size).toBe(0);
  });

  it("takes the mailboxes and aliases added by signing in", () => {
    const found = newAddresses({ ...NONE, signedIn: [{ email: "in@a.test", aliases: ["alias@a.test"] }] });
    expect([...found]).toEqual(["in@a.test", "alias@a.test"]);
  });

  it("never counts a sender from before the import as new", () => {
    const found = newAddresses({
      preview: [aliases("old@müller.de")],
      imported: [{ index: 0, email: "new@a.test", state: "added", skippedAliases: [] }],
      signedIn: [{ email: "Here@a.test", aliases: [] }],
      sendersBefore: ["here@a.test", "OLD@xn--mller-kva.de"],
    });
    expect([...found]).toEqual(["new@a.test"]);
  });
});

describe("writtenAsSender", () => {
  it("writes an address or a domain like a sender here", () => {
    const senders = ["Miku@müller.de"];
    expect(writtenAsSender("miku@xn--mller-kva.de", senders)).toBe("Miku@müller.de");
    expect(writtenAsSender("@XN--MLLER-KVA.de", senders)).toBe("@müller.de");
    expect(writtenAsSender("@müller.de", ["miku@xn--mller-kva.de"])).toBe("@xn--mller-kva.de");
  });

  it("prefers the sender that differs in case only", () => {
    const senders = ["miku@müller.de", "miku@xn--mller-kva.de"];
    expect(writtenAsSender("Miku@XN--mller-kva.de", senders)).toBe("miku@xn--mller-kva.de");
    expect(writtenAsSender("@XN--mller-kva.de", senders)).toBe("@xn--mller-kva.de");
  });

  it("leaves what no sender matches", () => {
    const senders = ["miku@example.org"];
    expect(writtenAsSender(" other@example.org ", senders)).toBe("other@example.org");
    expect(writtenAsSender("*", senders)).toBe("*");
    expect(writtenAsSender("@x <a@example.org>", senders)).toBe("@x <a@example.org>");
    expect(writtenAsSender("@a@example.org", senders)).toBe("@a@example.org");
  });
});

describe("offerSignatures", () => {
  const sources: AddressSources = {
    ...NONE,
    signedIn: [{ email: "Miku@müller.de", aliases: [] }],
    sendersBefore: ["here@a.test"],
  };
  const senders = ["here@a.test", "Miku@müller.de"];

  it("ticks only signatures of new addresses and says what the others change", () => {
    const offers = offerSignatures(
      ["miku@xn--mller-kva.de", "here@a.test", "gone@a.test", "@xn--mller-kva.de", " * "].map((email) =>
        signature(email),
      ),
      sources,
      senders,
    );
    expect(offers.map((each) => [each.index, each.signature.email, each.preticked, each.changes])).toEqual([
      [0, "Miku@müller.de", true, null],
      [1, "here@a.test", false, "address"],
      [2, "gone@a.test", false, "address"],
      [3, "@müller.de", false, "domain"],
      [4, "*", false, "allDomains"],
    ]);
  });

  it("never ticks a domain or all domains, whatever counts as new", () => {
    const listed = { ...NONE, signedIn: [{ email: "@a.test", aliases: ["*"] }] };
    const offers = offerSignatures([signature("@a.test"), signature("*")], listed, []);
    expect(offers.map((each) => each.preticked)).toEqual([false, false]);
  });

  it("cleans the HTML and drops the other device's id", () => {
    const html = '<p onclick="x()">Hi<script>x()</script><img src="https://t.example/p.gif"></p>';
    const [first] = offerSignatures(
      [signature("miku@müller.de", { name: "Work", html, forReplies: false })],
      sources,
      senders,
    );
    expect(first!.signature).toEqual({
      id: "",
      email: "Miku@müller.de",
      name: "Work",
      html: "<p>Hi</p>",
      forNew: true,
      forReplies: false,
    });
  });
});

describe("saveReceivedSignatures", () => {
  it("saves only the ticked ones, as new and cleaned", async () => {
    const { store, sent } = device(["a@a.test", "b@a.test"]);
    const offers = [offer(0, "a@a.test"), offer(1, "b@a.test", { html: '<p onclick="x()">B</p>' })];
    const result = await saveReceivedSignatures(offers, new Set([1]), store);
    expect(sent).toEqual([
      { id: "", email: "b@a.test", name: "b@a.test", html: "<p>B</p>", forNew: true, forReplies: true },
    ]);
    expect(result).toEqual({ saved: [offers[1]], failed: [] });
  });

  it("saves nothing when nothing is ticked", async () => {
    const { store, calls } = device(["a@a.test"]);
    const result = await saveReceivedSignatures([offer(0, "a@a.test")], new Set(), store);
    expect(calls).toEqual([]);
    expect(result).toEqual({ saved: [], failed: [] });
  });

  it("reads the signatures anew before each, so the first keeps its marks", async () => {
    const { store, calls, stored } = device(["a@a.test"]);
    await saveReceivedSignatures([offer(0, "a@a.test"), offer(1, "A@a.test")], new Set([0, 1]), store);
    expect(calls).toEqual(["list", "save a@a.test", "list", "save a@a.test"]);
    expect(stored().map((each) => [each.forNew, each.forReplies])).toEqual([
      [true, true],
      [false, false],
    ]);
  });

  it.each([
    ["new mail", { forNew: true, forReplies: false }, { forNew: false, forReplies: true }],
    ["replies", { forNew: false, forReplies: true }, { forNew: true, forReplies: false }],
  ])("leaves the default for %s that is there", async (_, existing, expected) => {
    const old = signature("A@xn--mller-kva.de", { id: "old", ...existing });
    const { store, sent } = device(["a@müller.de"], [old]);
    await saveReceivedSignatures([offer(0, "a@müller.de")], new Set([0]), store);
    expect(sent[0]).toMatchObject(expected);
  });

  it("keeps the marks it came with when only others have a default", async () => {
    const { store, sent } = device(["a@a.test"], [signature("b@a.test"), signature("*")]);
    await saveReceivedSignatures(
      [offer(0, "a@a.test", { forReplies: false }), offer(1, "@a.test")],
      new Set([0, 1]),
      store,
    );
    expect(sent.map((each) => [each.email, each.forNew, each.forReplies])).toEqual([
      ["a@a.test", true, false],
      ["@a.test", true, true],
    ]);
  });

  it("writes the address like the sender here when saving", async () => {
    const { store, sent } = device(["Miku@müller.de"]);
    await saveReceivedSignatures(
      [offer(0, "miku@xn--mller-kva.de"), offer(1, "@xn--mller-kva.de")],
      new Set([0, 1]),
      store,
    );
    expect(sent.map((each) => each.email)).toEqual(["Miku@müller.de", "@müller.de"]);
  });

  it("names a refused one and goes on", async () => {
    const { store, sent } = device(["a@a.test"]);
    const offers = [offer(0, "gone@a.test"), offer(1, "a@a.test")];
    const result = await saveReceivedSignatures(offers, new Set([0, 1]), store);
    expect(sent.map((each) => each.email)).toEqual(["a@a.test"]);
    expect(result).toEqual({ saved: [offers[1]], failed: [offers[0]] });
  });

  it("saves nothing it couldn't check the defaults for, and goes on", async () => {
    const { store, sent } = device(["a@a.test", "b@a.test"]);
    let reads = 0;
    const failing: SignatureStore = {
      ...store,
      listSignatures: () => (++reads === 1 ? Promise.reject(new Error("locked")) : store.listSignatures()),
    };
    const offers = [offer(0, "a@a.test"), offer(1, "b@a.test")];
    const result = await saveReceivedSignatures(offers, new Set([0, 1]), failing);
    expect(sent.map((each) => each.email)).toEqual(["b@a.test"]);
    expect(result).toEqual({ saved: [offers[1]], failed: [offers[0]] });
  });
});
