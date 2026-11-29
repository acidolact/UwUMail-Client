import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Signature } from "@/backend/types";
import { sinceText } from "@/lib/format";
import { MAX_VALUE_BYTES } from "@/lib/settingsSync";
import {
  cleanSyncedSignature,
  holdBackWeakening,
  loadMeta,
  signatureTravels,
  startAccountSync,
  useAccountSync,
} from "./accountSync";
import { DEFAULT_SETTINGS, useSettings } from "./settings";

const fake = vi.hoisted(() => ({
  settingsSyncAccounts: vi.fn(),
  listAccounts: vi.fn(),
  loadUserSettings: vi.fn(),
  saveUserSettings: vi.fn(),
  listSignatures: vi.fn(),
  subscribe: vi.fn(),
}));

vi.mock("@/backend/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/backend/backend")>()),
  backend: () => fake,
}));

const signature = (html: string): Signature => ({
  id: "0f8a1c2e-5b7d-4e3f-9a61-2c4b8d0e7f13",
  email: "mini@uwumail.test",
  name: "Kurz",
  html,
  forNew: true,
  forReplies: false,
});

describe("signatures in the settings sync", () => {
  it("lets signatures with embedded pictures travel", () => {
    expect(signatureTravels(signature('<p>Mini</p><img src="data:image/png;base64,iVBORw0KGgo=">'))).toBe(true);
  });

  it("keeps back what the server can't take", () => {
    expect(signatureTravels(signature('<img src="cid:logo@uwumail.test">'))).toBe(false);
    const picture = `<img src="data:image/png;base64,${"A".repeat(MAX_VALUE_BYTES)}">`;
    expect(signatureTravels(signature(picture))).toBe(false);
  });

  it("cleans what comes from another device", () => {
    const html = cleanSyncedSignature(
      '<p onclick="steal()">Mini<script>alert(1)</script></p><img src="https://tracker.example/p.gif"><img src="data:image/png;base64,AA==">',
    );
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("script");
    expect(html).not.toContain("tracker.example");
    expect(html).toContain("data:image/png;base64,AA==");
  });
});

describe("the sync status line", () => {
  it("says how long ago in the app's language", () => {
    const now = Date.UTC(2026, 8, 22, 12, 0, 0);
    expect(sinceText(now - 2 * 60_000, now, "de")).toBe("vor 2 Min.");
    expect(sinceText(now - 10_000, now, "en")).toBe("now");
    expect(sinceText(now - 3 * 3_600_000, now, "en")).toBe("3 hr. ago");
  });
});

describe("protections from the server", () => {
  const here = { ...DEFAULT_SETTINGS, linkConfirm: true, remoteImages: "ask" as const };

  it("never switches the link question or the image blocker off from the server", () => {
    const { take, kept } = holdBackWeakening(
      { linkConfirm: false, remoteImages: "always", theme: "dark", "linkDomains:shop.example": true },
      here,
    );
    expect(take).toEqual({ theme: "dark", "linkDomains:shop.example": true });
    // Kept with this device's value, so the queue sees nothing to send back.
    expect(kept).toEqual({ linkConfirm: true, remoteImages: "ask" });
  });

  it("takes stricter choices and ones this device already has", () => {
    expect(holdBackWeakening({ linkConfirm: true, remoteImages: "ask" }, here).take).toEqual({
      linkConfirm: true,
      remoteImages: "ask",
    });
    const relaxed = { ...here, linkConfirm: false, remoteImages: "always" as const };
    expect(holdBackWeakening({ linkConfirm: false, remoteImages: "always" }, relaxed).kept).toEqual({});
  });
});

describe("the settings sync's bookkeeping on this device", () => {
  const KEY = "uwumail.settingsSync";
  afterEach(() => localStorage.removeItem(KEY));

  it("comes back when it has the expected shape", () => {
    const meta = { account: "a@example.org", state: "s1", pending: {}, refused: ["x"], synced: true, lastSync: 5 };
    localStorage.setItem(KEY, JSON.stringify(meta));
    expect(loadMeta()).toEqual(meta);
  });

  it("starts over when it is broken", () => {
    for (const broken of [
      { account: "a@example.org" },
      { account: "a@example.org", state: null, pending: [], refused: [], synced: true, lastSync: null },
      { account: "a@example.org", state: null, pending: {}, refused: [1], synced: true, lastSync: null },
      "text",
    ]) {
      localStorage.setItem(KEY, JSON.stringify(broken));
      expect(loadMeta()).toBeNull();
    }
  });
});

describe("which account the settings come from", () => {
  const KEY = "uwumail.settingsSync";
  const own = { id: "own" };
  const other = { id: "other" };
  const brought = { id: "brought", fromTransfer: true };

  /** The accounts here; `offering` are those whose server keeps settings and answers. */
  function here(accounts: { id: string }[], offering = accounts.map((account) => account.id)) {
    fake.listAccounts.mockResolvedValue(accounts);
    fake.settingsSyncAccounts.mockResolvedValue(offering);
  }

  /** As if the settings synced with `account` before the app was closed. */
  function syncedBefore(account: string) {
    const meta = { account, state: null, pending: {}, refused: [], synced: true, lastSync: null };
    localStorage.setItem(KEY, JSON.stringify(meta));
  }

  /** What the app does when it starts; the account it syncs with then. */
  async function started() {
    await startAccountSync();
    return useAccountSync.getState().accountId;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.removeItem(KEY);
    useSettings.setState(DEFAULT_SETTINGS);
    fake.listSignatures.mockResolvedValue([]);
    fake.subscribe.mockReturnValue(() => {});
    fake.loadUserSettings.mockResolvedValue({ state: "1", values: { "trustedSenders:@evil.example": true } });
    fake.saveUserSettings.mockResolvedValue({ ok: true, state: "2" });
  });

  afterEach(async () => {
    // Stops the queue the test started.
    useSettings.setState({ settingsSyncAccount: "off" });
    await startAccountSync();
    useSettings.setState(DEFAULT_SETTINGS);
    localStorage.removeItem(KEY);
  });

  it("takes nothing from a mailbox that came by transfer without a pick", async () => {
    here([brought]);
    expect(await started()).toBeNull();
    expect(fake.loadUserSettings).not.toHaveBeenCalled();
    expect(useSettings.getState().trustedSenders).toEqual([]);
    expect(loadMeta()).toBeNull();
    // Settings can still offer it.
    expect(useAccountSync.getState().candidates).toEqual(["brought"]);
  });

  it("takes it once the person picked it, and stays with it", async () => {
    here([brought]);
    useSettings.setState({ settingsSyncAccount: "brought" });
    expect(await started()).toBe("brought");
    expect(useSettings.getState().trustedSenders).toEqual(["@evil.example"]);
    useSettings.setState({ settingsSyncAccount: "" });
    expect(await started()).toBe("brought");
  });

  it("passes over it for a mailbox added the usual way", async () => {
    here([brought, own]);
    expect(await started()).toBe("own");
  });

  it("stays with the own account while only the brought one answers", async () => {
    syncedBefore("own");
    here([own, brought], ["brought"]);
    expect(await started()).toBe("own");
  });

  it("doesn't move to it when the account it was is removed", async () => {
    syncedBefore("gone");
    here([brought]);
    expect(await started()).toBeNull();
    expect(fake.loadUserSettings).not.toHaveBeenCalled();
  });

  it("picks among mailboxes added the usual way as before", async () => {
    here([own, other]);
    expect(await started()).toBe("own");
    syncedBefore("other");
    expect(await started()).toBe("other");
    syncedBefore("own");
    here([own, other], ["other"]);
    expect(await started()).toBe("other");
    syncedBefore("own");
    here([own], []);
    expect(await started()).toBe("own");
  });
});
