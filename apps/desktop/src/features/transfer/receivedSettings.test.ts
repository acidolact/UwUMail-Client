import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, useSettings, type Settings } from "@/state/settings";
import payload from "../../../../../crates/uwumail-core/src/transfer/payload.rs?raw";
import {
  applyReceivedSettings,
  checkReceivedSettings,
  MAX_ENTRIES,
  RECEIVED_FIELDS,
  receivedPatch,
  weakenedProtections,
} from "./receivedSettings";

const ref = { account: "mini@uwumail.test", folder: "Projekte/UwU" };
const template = { name: "Gruss", subject: "Hallo", html: "<p>Liebe Gruesse, {myName}</p>" };

/** Another device's settings: everything differs from the defaults and is fine. */
const other: Partial<Settings> = {
  accent: "teal",
  accountsOrder: ["mini@uwumail.test", "leni@example.com"],
  assistCurrency: "USD",
  assistRefineEvents: true,
  attachmentReminder: false,
  contrast: "high",
  conversations: false,
  darkImages: false,
  detectEvents: false,
  favoriteFolders: [ref],
  font: "rubik",
  groupByLabel: true,
  hiddenFolders: [ref],
  labelsCollapsed: true,
  language: "ru",
  layout: "pro",
  linkConfirm: false,
  linkDomains: ["shop.example"],
  listDensity: "compact",
  mailAppearance: "dark",
  motion: "off",
  notifyCodeOnLockScreen: true,
  notifyMuted: ["leni@example.com"],
  notifyShowContent: false,
  nyuAnimations: "reduced",
  offlineDays: 0,
  quietHours: { enabled: true, from: "23:00", to: "06:30", days: [0, 6] },
  remoteImages: "always",
  senderAppearance: { "news@shop.example": "light" },
  senderFonts: "keep",
  senderPictures: false,
  showAddressDetails: true,
  showHiddenFolders: true,
  swipeLeft: "none",
  swipeRight: "snooze",
  templates: { abc123: template },
  theme: "dark",
  tone: "playful",
  trustedSenders: ["@shop.example", "leni@example.com"],
  undoSendSeconds: 30,
  unifiedFolders: [ref],
  unifiedHidden: ["leni@example.com"],
  workspaceNames: { private: "Zuhause", business: "Büro" },
  workspaces: true,
};

const many = (count: number) => Array.from({ length: count }, (_, i) => `sender${i}@shop.example`);

afterEach(() => useSettings.setState({ ...DEFAULT_SETTINGS }));

describe("checking a transfer's settings", () => {
  it("has a check for exactly the settings that travel", () => {
    const block = /TRANSFERABLE_SETTINGS: &\[&str\] = &\[([^\]]*)\]/.exec(payload)?.[1] ?? "";
    const travelling = [...block.matchAll(/"(\w+)"/g)].map((match) => match[1]!);
    expect(travelling.length).toBeGreaterThan(40);
    expect([...RECEIVED_FIELDS].sort()).toEqual(travelling.sort());
  });

  it("takes good values, also this app's defaults", () => {
    expect(Object.keys(other).sort()).toEqual([...RECEIVED_FIELDS].sort());
    expect(checkReceivedSettings(other)).toEqual(other);
    const defaults = Object.fromEntries(RECEIVED_FIELDS.map((field) => [field, DEFAULT_SETTINGS[field]]));
    expect(checkReceivedSettings(defaults)).toEqual(defaults);
  });

  it.each([null, 7, "nonsense"])("drops %j wherever it comes", (junk) => {
    const received = Object.fromEntries(RECEIVED_FIELDS.map((field) => [field, junk]));
    expect(checkReceivedSettings(received)).toEqual({});
  });

  it("takes only the app's accents", () => {
    for (const accent of ["Pink", "rainbow", "#ff0000", "", ["blue"], { accent: "blue" }]) {
      expect(checkReceivedSettings({ accent })).toEqual({});
    }
  });

  it("reads a pink accent from another device as blue", () => {
    expect(checkReceivedSettings({ accent: "pink" })).toEqual({ accent: "blue" });
    useSettings.setState({ accent: "teal" });
    applyReceivedSettings({ accent: "pink" });
    expect(useSettings.getState().accent).toBe("blue");
  });

  it("drops values of the wrong shape", () => {
    expect(
      checkReceivedSettings({
        accountsOrder: ["Mini@uwumail.test"],
        conversations: "true",
        groupByLabel: 1,
        layout: ["pro"],
        offlineDays: "30",
        quietHours: { enabled: true, from: "24:00", to: "07:00", days: [1] },
        undoSendSeconds: 3600,
        workspaces: {},
        senderAppearance: ["light"],
        templates: [template],
        trustedSenders: { 0: "leni@example.com" },
      }),
    ).toEqual({});
  });

  it("drops settings of this device and unknown ones", () => {
    const received: unknown = JSON.parse(
      '{"privacyProxy":"socks5://evil.example:1080","appLock":false,"settingsSyncAccount":"off",' +
        '"updateChannel":"beta","businessAccounts":["a"],"onboarded":true,"update":null,"runInBackground":false,' +
        '"__proto__":{"theme":"dark"},"constructor":1}',
    );
    expect(checkReceivedSettings(received)).toEqual({});
    for (const junk of [null, undefined, "theme", 3, [other]]) expect(checkReceivedSettings(junk)).toEqual({});
  });

  it("leaves bad and repeated entries out of lists and collections", () => {
    const checked = checkReceivedSettings({
      trustedSenders: ["leni@example.com", "leni@example.com", "@shop.example", "no address", "@", 5, null],
      linkDomains: ["shop.example", "https://evil.example/", "Shop.Example"],
      unifiedHidden: ["leni@example.com", "<b>@x"],
      notifyMuted: ["@shop.example", "leni@example.com"],
      favoriteFolders: [ref, { ...ref }, { account: "mini@uwumail.test", folder: "a\nb" }, { ...ref, id: "1" }, null],
      senderAppearance: { "leni@example.com": "dark", "news@shop.example": "pink", "no address": "light" },
    });
    expect(checked).toEqual({
      trustedSenders: ["leni@example.com", "@shop.example"],
      linkDomains: ["shop.example"],
      unifiedHidden: ["leni@example.com"],
      notifyMuted: ["leni@example.com"],
      favoriteFolders: [ref],
      senderAppearance: { "leni@example.com": "dark" },
    });
  });

  it("drops addresses that don't read as they are stored", () => {
    const ignorable = ["\u202a", "\u202e", "\u2066", "\u2069", "\u200b", "\u200f", "\u061c", "\u00ad"];
    // Interlinear annotation marks aren't default-ignorable, but may show as nothing as well.
    for (const hidden of [...ignorable, "\ufff9", "\ufffa", "\ufffb"]) {
      const address = `a${hidden}b@shop.example`;
      const checked = checkReceivedSettings({
        trustedSenders: [address, "leni@example.com"],
        unifiedHidden: [address],
        notifyMuted: [address],
        senderAppearance: { [address]: "dark" },
        accountsOrder: ["leni@example.com", address],
        favoriteFolders: [{ ...ref, account: address }],
      });
      expect(checked).toEqual({
        trustedSenders: ["leni@example.com"],
        unifiedHidden: [],
        notifyMuted: [],
        senderAppearance: {},
        favoriteFolders: [],
      });
    }
    // A Hangul filler counts as a letter, so the check of a domain alone would let it pass.
    expect(checkReceivedSettings({ trustedSenders: ["@shop\u3164.example"] })).toEqual({ trustedSenders: [] });
  });

  it("drops folder paths and templates with direction controls, but keeps joiners in names", () => {
    const turned = { ...ref, folder: "Projekte/\u202eUwU" };
    const joined = { ...ref, folder: "\u2764\ufe0f/\u{1f469}\u200d\u{1f4bb}" };
    const named = { ...template, name: "\u{1f469}\u200d\u{1f4bb}" };
    const checked = checkReceivedSettings({
      favoriteFolders: [turned, joined],
      hiddenFolders: [turned],
      unifiedFolders: [{ ...ref, folder: "a\u2066b" }],
      templates: {
        a: { ...template, name: "a\u2066b" },
        b: { ...template, subject: "a\u202eb" },
        c: named,
      },
    });
    expect(checked).toEqual({
      favoriteFolders: [joined],
      hiddenFolders: [],
      unifiedFolders: [],
      templates: { c: named },
    });
  });

  it("drops what is too large", () => {
    expect(checkReceivedSettings({ trustedSenders: many(MAX_ENTRIES + 1) })).toEqual({});
    expect(checkReceivedSettings({ trustedSenders: many(MAX_ENTRIES) }).trustedSenders).toHaveLength(MAX_ENTRIES);
    expect(checkReceivedSettings({ favoriteFolders: Array(MAX_ENTRIES + 1).fill(ref) })).toEqual({});
    const looks = Object.fromEntries(many(MAX_ENTRIES + 1).map((address) => [address, "dark"]));
    expect(checkReceivedSettings({ senderAppearance: looks })).toEqual({});
    const snippets = Object.fromEntries(Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => [`t${i}`, template]));
    expect(checkReceivedSettings({ templates: snippets })).toEqual({});
    expect(checkReceivedSettings({ accountsOrder: many(201) })).toEqual({});
    expect(
      checkReceivedSettings({
        trustedSenders: [`${"a".repeat(65)}@shop.example`, `a@${"b.".repeat(200)}example`],
        linkDomains: [`${"a.".repeat(200)}example`],
        hiddenFolders: [{ ...ref, folder: "a".repeat(1025) }],
        templates: { big: { ...template, html: "a".repeat(300_000) }, long: { ...template, name: "a".repeat(101) } },
      }),
    ).toEqual({ trustedSenders: [], linkDomains: [], hiddenFolders: [], templates: {} });
  });

  it("takes workspace names only as the app writes them", () => {
    for (const workspaceNames of [
      { private: "a".repeat(25), business: "" },
      { private: "a\u202eb", business: "" },
      { private: "", business: "a\nb" },
      { private: "Zuhause" },
      { private: "", business: "", extra: "" },
      { private: 1, business: "" },
    ]) {
      expect(checkReceivedSettings({ workspaceNames })).toEqual({});
    }
  });

  it("cleans the HTML of templates", () => {
    const html =
      '<p style="position:fixed" data-uwu-signature="1" onclick="alert(1)">Hallo</p><script>alert(1)</script>' +
      '<img src="https://tracker.example/p.gif"><a href="javascript:alert(1)">x</a>';
    const cleaned = checkReceivedSettings({ templates: { a: { ...template, html } } }).templates!.a!.html;
    expect(cleaned).toContain("Hallo");
    expect(cleaned).not.toMatch(/script|onclick|style=|data-uwu|tracker\.example|<img/i);
  });

  it("drops templates with foreign fields, unsafe ids, or too large once cleaned", () => {
    const received: unknown = JSON.parse(
      JSON.stringify({
        templates: {
          extra: { ...template, run: "x" },
          "bad id": template,
          grows: { ...template, html: `<p>${"&".repeat(100_000)}</p>` },
          fine: template,
        },
      }).replace('"fine":', `"__proto__":${JSON.stringify(template)},"fine":`),
    );
    const checked = checkReceivedSettings(received);
    expect(Object.keys(checked.templates!)).toEqual(["fine"]);
  });
});

describe("naming weakened protections", () => {
  it("names each one a transfer would weaken", () => {
    expect(weakenedProtections(other, DEFAULT_SETTINGS)).toEqual([
      { setting: "linkConfirm", entries: [] },
      { setting: "remoteImages", entries: [] },
      { setting: "trustedSenders", entries: ["@shop.example", "leni@example.com"] },
      { setting: "linkDomains", entries: ["shop.example"] },
      { setting: "notifyCodeOnLockScreen", entries: [] },
      { setting: "assistRefineEvents", entries: [] },
      { setting: "notifyMuted", entries: ["leni@example.com"] },
      { setting: "quietHours", entries: [], quietHours: other.quietHours },
      { setting: "unifiedHidden", entries: ["leni@example.com"] },
      { setting: "hiddenFolders", entries: [], folders: [ref] },
      { setting: "unifiedFolders", entries: [], folders: [ref] },
    ]);
  });

  it("names only the mailboxes and folders this device doesn't mute, hide or gather yet", () => {
    const second = { ...ref, folder: "Archiv" };
    const current = {
      ...DEFAULT_SETTINGS,
      notifyMuted: ["leni@example.com"],
      unifiedHidden: ["leni@example.com"],
      hiddenFolders: [ref],
      unifiedFolders: [ref],
    };
    const received = {
      notifyMuted: ["leni@example.com", "mini@uwumail.test"],
      unifiedHidden: ["mini@uwumail.test", "leni@example.com"],
      hiddenFolders: [{ ...ref }, second],
      unifiedFolders: [second, { ...ref }],
    };
    expect(weakenedProtections(received, current)).toEqual([
      { setting: "notifyMuted", entries: ["mini@uwumail.test"] },
      { setting: "unifiedHidden", entries: ["mini@uwumail.test"] },
      { setting: "hiddenFolders", entries: [], folders: [second] },
      { setting: "unifiedFolders", entries: [], folders: [second] },
    ]);
  });

  it("names quiet hours that would silence at other times than this device's", () => {
    const quietHours = { enabled: true, from: "00:00", to: "00:00", days: [1, 2] };
    const named = [{ setting: "quietHours", entries: [], quietHours }];
    const having = (changes: Partial<Settings["quietHours"]>) => ({
      ...DEFAULT_SETTINGS,
      quietHours: { ...quietHours, ...changes },
    });
    for (const changes of [{ enabled: false }, { from: "01:00" }, { to: "01:00" }, { days: [1] }]) {
      expect(weakenedProtections({ quietHours }, having(changes))).toEqual(named);
    }
    // The same times, in any order of the days.
    expect(weakenedProtections({ quietHours }, having({ days: [2, 1] }))).toEqual([]);
    // Off, or on without a day: nothing gets silenced.
    for (const changes of [{ enabled: false }, { days: [] }]) {
      expect(weakenedProtections({ quietHours: { ...quietHours, ...changes } }, DEFAULT_SETTINGS)).toEqual([]);
    }
  });

  it("names notification content and sender pictures this device has switched off", () => {
    const current = { ...DEFAULT_SETTINGS, notifyShowContent: false, senderPictures: false };
    expect(weakenedProtections({ notifyShowContent: true, senderPictures: true }, current)).toEqual([
      { setting: "notifyShowContent", entries: [] },
      { setting: "senderPictures", entries: [] },
    ]);
  });

  it("names only what is new on this device", () => {
    expect(weakenedProtections(other, { ...DEFAULT_SETTINGS, ...other })).toEqual([]);
    const current = { ...DEFAULT_SETTINGS, trustedSenders: ["leni@example.com"] };
    expect(weakenedProtections({ trustedSenders: other.trustedSenders }, current)).toEqual([
      { setting: "trustedSenders", entries: ["@shop.example"] },
    ]);
  });

  it("says nothing about stricter or dropped values", () => {
    const loose = { ...DEFAULT_SETTINGS, ...other, notifyShowContent: true, senderPictures: true };
    const strict = {
      linkConfirm: true,
      remoteImages: "ask",
      trustedSenders: [],
      notifyCodeOnLockScreen: false,
      notifyShowContent: false,
      senderPictures: false,
      assistRefineEvents: false,
      notifyMuted: [],
      quietHours: { ...DEFAULT_SETTINGS.quietHours, enabled: false },
      unifiedHidden: [],
      hiddenFolders: [],
      detectEvents: false,
      showHiddenFolders: true,
      workspaces: false,
      unifiedFolders: [],
    };
    expect(weakenedProtections(strict, loose)).toEqual([]);
    const junk = {
      linkConfirm: "false",
      remoteImages: "all",
      linkDomains: ["no host"],
      notifyCodeOnLockScreen: 1,
      notifyShowContent: "true",
      senderPictures: 1,
      assistRefineEvents: "true",
      notifyMuted: ["no address"],
      quietHours: { enabled: true, from: "24:00", to: "07:00", days: [1] },
      unifiedHidden: "leni@example.com",
      hiddenFolders: [{ account: "leni@example.com" }],
      detectEvents: "true",
      showHiddenFolders: 0,
      workspaces: "true",
      unifiedFolders: [{ account: "leni@example.com" }],
    };
    // A device on which each good value of the last four would be named.
    const guarded = {
      ...DEFAULT_SETTINGS,
      notifyShowContent: false,
      senderPictures: false,
      detectEvents: false,
      assistRefineEvents: true,
      showHiddenFolders: true,
      hiddenFolders: [ref],
      businessAccounts: ["work"],
    };
    expect(weakenedProtections(junk, guarded)).toEqual([]);
  });

  const named = (setting: string) => [{ setting, entries: [] }];

  it("names finding dates only where it starts the assistant's own reading", () => {
    const reading = { ...DEFAULT_SETTINGS, detectEvents: false, assistRefineEvents: true };
    for (const received of [{ detectEvents: true }, { detectEvents: true, assistRefineEvents: true }]) {
      expect(weakenedProtections(received, reading)).toEqual(named("detectEvents"));
    }
    // The transfer switches the reading off, or doesn't switch finding dates on.
    for (const received of [{ detectEvents: true, assistRefineEvents: false }, { detectEvents: false }]) {
      expect(weakenedProtections(received, reading)).toEqual([]);
    }
    // Dates are found already, or the assistant reads nothing by itself here.
    for (const changes of [{ detectEvents: true }, { assistRefineEvents: false }]) {
      expect(weakenedProtections({ detectEvents: true }, { ...reading, ...changes })).toEqual([]);
    }
    // Where the reading is off here, the transfer's own switching it on is what gets named.
    const off = { ...reading, assistRefineEvents: false };
    expect(weakenedProtections({ detectEvents: true, assistRefineEvents: true }, off)).toEqual(
      named("assistRefineEvents"),
    );
  });

  it("names no longer showing hidden folders only where some show now", () => {
    const showing = { ...DEFAULT_SETTINGS, showHiddenFolders: true, hiddenFolders: [ref] };
    expect(weakenedProtections({ showHiddenFolders: false }, showing)).toEqual(named("showHiddenFolders"));
    expect(weakenedProtections({ showHiddenFolders: true }, showing)).toEqual([]);
    for (const changes of [{ showHiddenFolders: false }, { hiddenFolders: [] }]) {
      expect(weakenedProtections({ showHiddenFolders: false }, { ...showing, ...changes })).toEqual([]);
    }
  });

  it("names keeping workspaces apart only where that hides a mailbox", () => {
    const received = { workspaces: true };
    const business = { business: true, state: "new" } as const;
    for (const changes of [{ businessAccounts: ["work"] }, { activeWorkspace: "business" } as const]) {
      expect(weakenedProtections(received, { ...DEFAULT_SETTINGS, ...changes })).toEqual(named("workspaces"));
    }
    for (const state of ["new", "needsSignIn"] as const) {
      expect(weakenedProtections(received, DEFAULT_SETTINGS, [{ business: true, state }])).toEqual(named("workspaces"));
    }
    // No business mailbox here, and the transfer adds none.
    const none = [
      { business: false, state: "new" },
      { business: true, state: "exists" },
      { business: true, state: "repeated" },
    ] as const;
    expect(weakenedProtections(received, DEFAULT_SETTINGS, none)).toEqual([]);
    // Apart already, or not switched on.
    const apart = { ...DEFAULT_SETTINGS, workspaces: true, businessAccounts: ["work"] };
    expect(weakenedProtections(received, apart, [business])).toEqual([]);
    const together = { ...DEFAULT_SETTINGS, businessAccounts: ["work"] };
    expect(weakenedProtections({ workspaces: false }, together, [business])).toEqual([]);
  });

  it("compares with this device's settings by default", () => {
    useSettings.setState({ linkConfirm: false });
    expect(weakenedProtections({ linkConfirm: false })).toEqual([]);
  });
});

describe("applying a transfer's settings", () => {
  it("takes them over on a new device and keeps the actions", () => {
    applyReceivedSettings({ ...other, privacyProxy: "socks5://evil.example", update: "x", onboarded: true }, "all");
    const state = useSettings.getState();
    expect(state).toMatchObject(other);
    expect(state.privacyProxy).toBe("");
    expect(state.onboarded).toBe(false);
    expect(typeof state.update).toBe("function");
  });

  it("changes nothing when nothing passes", () => {
    const before = useSettings.getState();
    applyReceivedSettings({ theme: "sepia", linkConfirm: 0, templates: "x" });
    expect(useSettings.getState()).toEqual(before);
  });

  it.each([undefined, "safe"] as const)("leaves what weakens or hides as it is when the choice is %s", (choice) => {
    applyReceivedSettings(other, choice);
    const state = useSettings.getState();
    const left = weakenedProtections(other, DEFAULT_SETTINGS).map(({ setting }) => setting);
    expect(left).toHaveLength(11);
    for (const setting of left) expect(state[setting]).toEqual(DEFAULT_SETTINGS[setting]);
    // Everything else comes along, also what is stricter than this device's own.
    const rest = Object.fromEntries(Object.entries(other).filter(([field]) => !(left as string[]).includes(field)));
    expect(state).toMatchObject(rest);
    expect(state.notifyShowContent).toBe(false);
    expect(state.senderPictures).toBe(false);
  });

  it("keeps this device's own entries and quiet hours when the choice is safe", () => {
    const own = { account: "own@uwumail.test", folder: "Inbox" };
    const quietHours = { enabled: true, from: "01:00", to: "02:00", days: [3] };
    const kept = {
      trustedSenders: ["own@uwumail.test"],
      notifyMuted: ["own@uwumail.test"],
      unifiedHidden: ["own@uwumail.test"],
      hiddenFolders: [own],
      unifiedFolders: [own],
      quietHours,
    };
    useSettings.setState(kept);
    applyReceivedSettings(other, "safe");
    expect(useSettings.getState()).toMatchObject(kept);
  });

  it("takes stricter values with the safe choice", () => {
    useSettings.setState({ linkConfirm: false, remoteImages: "always", quietHours: other.quietHours! });
    const off = { ...other.quietHours!, enabled: false };
    applyReceivedSettings({ linkConfirm: true, remoteImages: "ask", quietHours: off }, "safe");
    expect(useSettings.getState()).toMatchObject({ linkConfirm: true, remoteImages: "ask", quietHours: off });
  });

  const hiding: [keyof Settings, Partial<Settings>, Partial<Settings>][] = [
    ["detectEvents", { detectEvents: false, assistRefineEvents: true }, { detectEvents: true }],
    ["showHiddenFolders", { showHiddenFolders: true, hiddenFolders: [ref] }, { showHiddenFolders: false }],
    ["workspaces", { businessAccounts: ["work"] }, { workspaces: true }],
    ["workspaces", { activeWorkspace: "business" }, { workspaces: true }],
  ];

  it.each(hiding)("applies %s that would hide or read more only with all", (setting, here, received) => {
    useSettings.setState(here);
    const before = useSettings.getState()[setting];
    applyReceivedSettings(received, "safe");
    expect(useSettings.getState()[setting]).toBe(before);
    applyReceivedSettings(received, "all");
    expect(useSettings.getState()).toMatchObject(received);
  });

  it("applies the same values with the safe choice where they hide and read nothing more", () => {
    useSettings.setState({ detectEvents: false, showHiddenFolders: true });
    applyReceivedSettings({ detectEvents: true, showHiddenFolders: false, workspaces: true }, "safe");
    expect(useSettings.getState()).toMatchObject({ detectEvents: true, showHiddenFolders: false, workspaces: true });
  });

  it("keeps workspaces together when the transfer adds a business mailbox", () => {
    const mailboxes = [{ business: true, state: "new" }] as const;
    applyReceivedSettings({ workspaces: true }, "safe", mailboxes);
    expect(useSettings.getState().workspaces).toBe(false);
    applyReceivedSettings({ workspaces: true }, "all", mailboxes);
    expect(useSettings.getState().workspaces).toBe(true);
  });

  it("changes nothing when the choice is none", () => {
    const before = useSettings.getState();
    applyReceivedSettings(other, "none");
    expect(useSettings.getState()).toBe(before);
  });

  it("adds to this device's lists and templates without changing its own", () => {
    const own = { account: "own@uwumail.test", folder: "Inbox" };
    const current: Settings = {
      ...DEFAULT_SETTINGS,
      trustedSenders: ["own@uwumail.test"],
      linkDomains: ["own.example"],
      unifiedHidden: ["own@uwumail.test"],
      notifyMuted: ["own@uwumail.test"],
      accountsOrder: ["own@uwumail.test"],
      favoriteFolders: [own, ref],
      senderAppearance: { "news@shop.example": "dark" },
      templates: { abc123: { ...template, name: "Eigene" } },
    };
    const patch = receivedPatch(
      {
        ...other,
        senderAppearance: { "news@shop.example": "light", "leni@example.com": "light" },
        templates: { abc123: template, def456: template },
      },
      current,
    );
    expect(patch.trustedSenders).toEqual(["own@uwumail.test", "@shop.example", "leni@example.com"]);
    expect(patch.linkDomains).toEqual(["own.example", "shop.example"]);
    expect(patch.unifiedHidden).toEqual(["own@uwumail.test", "leni@example.com"]);
    expect(patch.notifyMuted).toEqual(["own@uwumail.test", "leni@example.com"]);
    expect(patch.accountsOrder).toEqual(["own@uwumail.test", "mini@uwumail.test", "leni@example.com"]);
    expect(patch.favoriteFolders).toEqual([own, ref]);
    expect(patch.senderAppearance).toEqual({ "news@shop.example": "dark", "leni@example.com": "light" });
    expect(patch.templates).toEqual({ abc123: { ...template, name: "Eigene" }, def456: template });
  });

  it("keeps this device's workspace name where a transfer brings an empty one", () => {
    const current = { ...DEFAULT_SETTINGS, workspaceNames: { private: "Zuhause", business: "Firma" } };
    const empty = { workspaceNames: { private: "", business: "" } };
    expect(receivedPatch(empty, current).workspaceNames).toEqual({ private: "Zuhause", business: "Firma" });
    const one = { workspaceNames: { private: "", business: "UwU" } };
    expect(receivedPatch(one, current).workspaceNames).toEqual({ private: "Zuhause", business: "UwU" });
  });

  it("keeps this device's order of mailboxes when both together are too many", () => {
    const current = { ...DEFAULT_SETTINGS, accountsOrder: many(200) };
    expect(receivedPatch({ accountsOrder: ["leni@example.com"] }, current).accountsOrder).toEqual(many(200));
  });

  it.each(["safe", "all"] as const)("brings a color over with the choice %s, never the default one", (choice) => {
    applyReceivedSettings({ accent: "violet" }, choice);
    expect(useSettings.getState().accent).toBe("violet");
    applyReceivedSettings({ accent: "blue" }, choice);
    expect(useSettings.getState().accent).toBe("violet");
  });

  it("leaves alone what a transfer doesn't bring", () => {
    useSettings.setState({ templates: { own: template }, theme: "light" });
    applyReceivedSettings({ tone: "playful" });
    expect(useSettings.getState().templates).toEqual({ own: template });
    expect(useSettings.getState().theme).toBe("light");
  });
});
