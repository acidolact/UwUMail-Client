import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend } from "@/backend/backend";
import type { Identity, TransferAliasPreview } from "@/backend/types";
import { addReceivedAliases } from "./receivedAliases";

const addIdentity = vi.fn<Backend["addIdentity"]>();
const listIdentities = vi.fn<Backend["listIdentities"]>();

vi.mock("@/backend/backend", async (original) => ({
  ...(await original<typeof import("@/backend/backend")>()),
  backend: () => ({ addIdentity, listIdentities }),
}));

const identity = (email: string): Identity => ({
  id: email,
  accountId: "a1",
  email,
  name: "Miku",
  primary: false,
  fromServer: false,
});
const alias = (email: string, skipped = false): TransferAliasPreview => ({ email, name: `Name of ${email}`, skipped });

describe("the aliases of a signed-in mailbox", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    listIdentities.mockResolvedValue([]);
    addIdentity.mockImplementation(async (_account, email) => identity(email));
  });

  it("adds them to the new mailbox with their names, but not the skipped ones", async () => {
    const outcome = await addReceivedAliases("a1", [alias("one@example.org"), alias("two@example.org", true)]);
    expect(outcome).toEqual({ added: ["one@example.org"], notAdded: ["two@example.org"] });
    expect(addIdentity.mock.calls).toEqual([["a1", "one@example.org", "Name of one@example.org"]]);
  });

  it("leaves out an address that is a sender here, whatever its case or the form of its domain", async () => {
    listIdentities.mockResolvedValue([identity("Team@Example.org"), identity("miku@xn--bcher-kva.example")]);
    const outcome = await addReceivedAliases("a1", [alias("team@example.ORG"), alias("Miku@Bücher.example")]);
    expect(outcome).toEqual({ added: [], notAdded: ["team@example.ORG", "Miku@Bücher.example"] });
    expect(addIdentity).not.toHaveBeenCalled();
  });

  it("adds an address only once", async () => {
    const outcome = await addReceivedAliases("a1", [alias("one@example.org"), alias("ONE@example.org")]);
    expect(outcome).toEqual({ added: ["one@example.org"], notAdded: ["ONE@example.org"] });
    expect(addIdentity).toHaveBeenCalledTimes(1);
  });

  it("names the one that can't be added and goes on with the rest", async () => {
    addIdentity.mockRejectedValueOnce(new Error("refused"));
    const outcome = await addReceivedAliases("a1", [alias("one@example.org"), alias("two@example.org")]);
    expect(outcome).toEqual({ added: ["two@example.org"], notAdded: ["one@example.org"] });
  });

  it("adds none when the senders here can't be read", async () => {
    listIdentities.mockRejectedValue(new Error("unreadable"));
    const outcome = await addReceivedAliases("a1", [alias("one@example.org"), alias("two@example.org")]);
    expect(outcome).toEqual({ added: [], notAdded: ["one@example.org", "two@example.org"] });
    expect(addIdentity).not.toHaveBeenCalled();
  });

  it("asks for nothing when there is no alias", async () => {
    expect(await addReceivedAliases("a1", [])).toEqual({ added: [], notAdded: [] });
    expect(listIdentities).not.toHaveBeenCalled();
  });
});
