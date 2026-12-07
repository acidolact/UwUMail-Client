// The settings of a received transfer: other people's data until each value passed its check here.
// Anything else (unknown keys, this device's own settings, broken or oversized values) is left
// out. Applying never takes away or changes a list entry or a template this device already has,
// and what lowers a protection or hides something is applied only when the person asked for it.

import type { TransferAccountPreview } from "@/backend/types";
import { DEFAULT_ACCENT } from "@/lib/accent";
import { foreignHtml } from "@/lib/safeHtml";
import {
  ARRANGEMENT,
  folderRefId,
  isFolderRef,
  isSyncable,
  KEYED_CHOICES,
  readAccent,
  NOTIFY_MUTED_PREFIX,
  QUIET_HOURS_KEY,
  TEMPLATE_PREFIX,
} from "@/lib/settingsSync";
import { isFontChoice, isSenderFonts } from "@/lib/fonts";
import {
  useSettings,
  type FolderRef,
  type MailTemplate,
  type QuietHours,
  type Settings,
  type SwipeAction,
} from "@/state/settings";

/** The most entries one list or collection may bring; a larger one is dropped as a whole. */
export const MAX_ENTRIES = 1000;
/** The most mailboxes the order of mailboxes may name, as the settings sync has it. */
const ORDER_MAX = 200;
/** The longest own name of a workspace, as its field in the settings takes it. */
const WORKSPACE_NAME_MAX = 24;
/** Control characters and what makes text read differently from what is stored. */
const UNREADABLE = /[\p{Cc}\u2028-\u202e\u2066-\u2069]/u;
/**
 * What shows as nothing, direction marks among it, and the interlinear annotation marks U+FFF9 to
 * U+FFFB, which may show as nothing too (as in uwumail-core). Names may need it, addresses never.
 */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]/u;
const SWIPES: readonly SwipeAction[] = ["read", "archive", "spam", "trash", "flag", "snooze", "none"];

/** The value as this device may take it, or `undefined`. */
type Check<T> = (value: unknown) => T | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Addresses are told apart by eye (as in uwumail-core): nothing reordered, nothing invisible. */
function isPlainAddress(address: string): boolean {
  return !UNREADABLE.test(address) && !INVISIBLE.test(address);
}

/** A value the settings sync takes under this key. */
function synced<T>(key: string): Check<T> {
  return (value) => (isSyncable(key, value) ? (value as T) : undefined);
}

function oneOf<T>(allowed: readonly T[]): Check<T> {
  return (value) => allowed.find((each) => each === value);
}

const flag: Check<boolean> = (value) => (typeof value === "boolean" ? value : undefined);

/** A list the sync keeps as one key per entry: bad and repeated entries are left out. */
function list(prefix: string): Check<string[]> {
  return (value) => {
    if (!Array.isArray(value) || value.length > MAX_ENTRIES) return undefined;
    const good = value.filter(
      (entry): entry is string =>
        typeof entry === "string" && isSyncable(`${prefix}${entry}`, true) && isPlainAddress(entry),
    );
    return [...new Set(good)];
  };
}

/** A collection the sync keeps as one key per entry, by address or id: bad entries are left out. */
function collection<T>(prefix: string): Check<Record<string, T>> {
  return (value) => {
    if (!isRecord(value)) return undefined;
    const entries = Object.entries(value);
    if (entries.length > MAX_ENTRIES) return undefined;
    const good = entries.filter(([id, entry]) => isSyncable(`${prefix}${id}`, entry) && isPlainAddress(id));
    return Object.fromEntries(good) as Record<string, T>;
  };
}

function uniqueRefs(refs: readonly FolderRef[]): FolderRef[] {
  return [...new Map(refs.map((ref) => [folderRefId(ref), ref])).values()];
}

const folders: Check<FolderRef[]> = (value) => {
  if (!Array.isArray(value) || value.length > MAX_ENTRIES) return undefined;
  const good = value.filter(isFolderRef);
  return uniqueRefs(good.filter((ref) => isPlainAddress(ref.account) && !UNREADABLE.test(ref.folder)));
};

/** Taken or dropped as a whole, like in the sync. */
const accountsOrder: Check<string[]> = (value) => {
  const order = synced<string[]>(ARRANGEMENT.accountsOrder)(value);
  return order?.every(isPlainAddress) ? order : undefined;
};

/**
 * Templates with their HTML cleaned. One whose name or subject reads differently from what is
 * stored, or that no longer fits once cleaned, is left out.
 */
const templates: Check<Record<string, MailTemplate>> = (value) => {
  const good = collection<MailTemplate>(TEMPLATE_PREFIX)(value);
  if (!good) return undefined;
  const cleaned = Object.entries(good)
    .filter(([, { name, subject }]) => !UNREADABLE.test(name) && !UNREADABLE.test(subject))
    .map(([id, { name, subject, html }]) => [id, { name, subject, html: foreignHtml(html) }] as const)
    .filter(([id, template]) => isSyncable(`${TEMPLATE_PREFIX}${id}`, template));
  return Object.fromEntries(cleaned);
};

const workspaceNames: Check<Settings["workspaceNames"]> = (value) => {
  if (!isRecord(value) || Object.keys(value).length !== 2) return undefined;
  const { private: own, business } = value;
  const fits = (name: unknown): name is string =>
    typeof name === "string" && name.length <= WORKSPACE_NAME_MAX && !UNREADABLE.test(name);
  return fits(own) && fits(business) ? { private: own, business } : undefined;
};

/**
 * One check for every setting a transfer may carry (`TRANSFERABLE_SETTINGS` in uwumail-core). A
 * setting without a check here is never taken.
 */
const CHECKS = {
  accent: (value) => synced<Settings["accent"]>(KEYED_CHOICES.accent)(readAccent(value)),
  accountsOrder,
  assistCurrency: synced(KEYED_CHOICES.assistCurrency),
  assistRefineEvents: synced(KEYED_CHOICES.assistRefineEvents),
  attachmentReminder: synced(KEYED_CHOICES.attachmentReminder),
  contrast: oneOf(["system", "normal", "high"]),
  conversations: synced("conversations"),
  darkImages: synced("darkImages"),
  detectEvents: synced(KEYED_CHOICES.detectEvents),
  favoriteFolders: folders,
  font: (value) => (isFontChoice(value) ? value : undefined),
  groupByLabel: flag,
  hiddenFolders: folders,
  labelsCollapsed: flag,
  language: synced("language"),
  layout: oneOf(["simple", "pro"]),
  linkConfirm: synced("linkConfirm"),
  linkDomains: list("linkDomains:"),
  listDensity: oneOf(["relaxed", "compact"]),
  mailAppearance: synced("mailAppearance"),
  motion: oneOf(["system", "on", "off"]),
  notifyCodeOnLockScreen: flag,
  notifyMuted: list(NOTIFY_MUTED_PREFIX),
  notifyShowContent: flag,
  nyuAnimations: synced(KEYED_CHOICES.nyuAnimations),
  offlineDays: oneOf([30, 90, 365, 0]),
  quietHours: synced(QUIET_HOURS_KEY),
  remoteImages: synced("remoteImages"),
  senderAppearance: collection<"light" | "dark">("senderAppearance:"),
  senderFonts: (value) => (isSenderFonts(value) ? value : undefined),
  senderPictures: synced("senderPictures"),
  showAddressDetails: flag,
  showHiddenFolders: flag,
  swipeLeft: oneOf(SWIPES),
  swipeRight: oneOf(SWIPES),
  templates,
  theme: synced("theme"),
  tone: synced("tone"),
  trustedSenders: list("trustedSenders:"),
  undoSendSeconds: synced("undoSendSeconds"),
  unifiedFolders: folders,
  unifiedHidden: list(`${ARRANGEMENT.unifiedHidden}:`),
  workspaceNames,
  workspaces: flag,
} satisfies { [Field in keyof Settings]?: Check<Settings[Field]> };

export const RECEIVED_FIELDS = Object.keys(CHECKS) as (keyof typeof CHECKS)[];

/** The settings of a transfer that passed their checks; everything else is dropped. */
export function checkReceivedSettings(received: unknown): Partial<Settings> {
  if (!isRecord(received)) return {};
  const checked: Record<string, unknown> = {};
  for (const field of RECEIVED_FIELDS) {
    if (!Object.hasOwn(received, field)) continue;
    const value = CHECKS[field](received[field]);
    if (value !== undefined) checked[field] = value;
  }
  return checked as Partial<Settings>;
}

/** The settings whose transferred value can weaken a protection of this device or hide something. */
export type WeakeningSetting =
  | "linkConfirm"
  | "remoteImages"
  | "trustedSenders"
  | "linkDomains"
  | "notifyCodeOnLockScreen"
  | "notifyShowContent"
  | "senderPictures"
  | "assistRefineEvents"
  | "detectEvents"
  | "notifyMuted"
  | "quietHours"
  | "unifiedHidden"
  | "hiddenFolders"
  | "showHiddenFolders"
  | "workspaces"
  | "unifiedFolders";

export interface Weakening {
  setting: WeakeningSetting;
  /** What would be added to the list, still other people's text; empty for everything else. */
  entries: string[];
  /**
   * The folders that would be hidden or added to the unified inbox, still other people's text;
   * `hiddenFolders` and `unifiedFolders` only.
   */
  folders?: FolderRef[];
  /** The quiet hours that would replace this device's; `quietHours` only. */
  quietHours?: QuietHours;
}

/** What of a transfer's mailboxes tells whether keeping workspaces apart would hide one of them. */
export type ReceivedMailbox = Pick<TransferAccountPreview, "business" | "state">;

/** The same times on the same days, in whatever order the days come. */
function sameTimes(a: QuietHours, b: QuietHours): boolean {
  const days = (hours: QuietHours) => [...hours.days].sort().join();
  return a.from === b.from && a.to === b.to && days(a) === days(b);
}

/**
 * What applying all of a transfer's settings would weaken or hide on this device, so the person
 * reads it before importing and chooses: links opening without the question, remote pictures
 * loading for everyone or for more senders, codes on the lock screen, sender and subject in
 * notifications, sender pictures from elsewhere, the assistant reading every opened mail (switched
 * on itself, or through finding dates where it is on already), mailboxes that stop notifying, quiet
 * hours, mailboxes and folders left out of sight (also by no longer showing hidden folders or by
 * keeping workspaces apart), and more folders in the unified inbox, which may be junk.
 * `mailboxes` are the transfer's: a business one among them is hidden once workspaces are apart.
 */
export function weakenedProtections(
  received: unknown,
  current: Settings = useSettings.getState(),
  mailboxes: readonly ReceivedMailbox[] = [],
): Weakening[] {
  const checked = checkReceivedSettings(received);
  const found: Weakening[] = [];
  const added = (setting: "trustedSenders" | "linkDomains" | "notifyMuted" | "unifiedHidden") => {
    const entries = (checked[setting] ?? []).filter((entry) => !current[setting].includes(entry));
    if (entries.length > 0) found.push({ setting, entries });
  };
  const addedFolders = (setting: "hiddenFolders" | "unifiedFolders") => {
    const own = new Set(current[setting].map(folderRefId));
    const folders = (checked[setting] ?? []).filter((ref) => !own.has(folderRefId(ref)));
    if (folders.length > 0) found.push({ setting, entries: [], folders });
  };
  if (checked.linkConfirm === false && current.linkConfirm) found.push({ setting: "linkConfirm", entries: [] });
  if (checked.remoteImages === "always" && current.remoteImages !== "always") {
    found.push({ setting: "remoteImages", entries: [] });
  }
  added("trustedSenders");
  added("linkDomains");
  // Switches that protect while off.
  for (const setting of [
    "notifyCodeOnLockScreen",
    "notifyShowContent",
    "senderPictures",
    "assistRefineEvents",
  ] as const) {
    if (checked[setting] === true && !current[setting]) found.push({ setting, entries: [] });
  }
  // The assistant reads by itself only while dates are looked for. A transfer that switches its
  // reading off anyway starts nothing.
  if (
    checked.detectEvents === true &&
    !current.detectEvents &&
    current.assistRefineEvents &&
    checked.assistRefineEvents !== false
  ) {
    found.push({ setting: "detectEvents", entries: [] });
  }
  added("notifyMuted");
  // Quiet hours that are off or have no day silence nothing.
  const quiet = checked.quietHours;
  if (
    quiet?.enabled &&
    quiet.days.length > 0 &&
    !(current.quietHours.enabled && sameTimes(quiet, current.quietHours))
  ) {
    found.push({ setting: "quietHours", entries: [], quietHours: quiet });
  }
  added("unifiedHidden");
  addedFolders("hiddenFolders");
  // Only where hidden folders show now.
  if (checked.showHiddenFolders === false && current.showHiddenFolders && current.hiddenFolders.length > 0) {
    found.push({ setting: "showHiddenFolders", entries: [] });
  }
  // Apart, only the open workspace shows. That hides something once a mailbox here or in the
  // transfer is a business one, or the business workspace is the open one.
  const business =
    current.businessAccounts.length > 0 ||
    current.activeWorkspace === "business" ||
    mailboxes.some((mailbox) => mailbox.business && (mailbox.state === "new" || mailbox.state === "needsSignIn"));
  if (checked.workspaces === true && !current.workspaces && business) {
    found.push({ setting: "workspaces", entries: [] });
  }
  addedFolders("unifiedFolders");
  return found;
}

/**
 * What applying changes: a checked choice replaces this device's; checked list entries, sender
 * appearances and templates are added to its own, which stay as they are. An empty workspace name
 * and the default accent keep this device's.
 */
export function receivedPatch(received: unknown, current: Settings): Partial<Settings> {
  const patch = checkReceivedSettings(received);
  // Every device starts with the default accent: arriving, it doesn't replace a color picked here,
  // which the settings sync would then take away on the other devices too. A stored pink is a
  // choice, read as blue, so it does replace what this device has.
  const keptPink = isRecord(received) && received.accent === "pink";
  if (patch.accent === DEFAULT_ACCENT && !keptPink) delete patch.accent;
  for (const field of ["trustedSenders", "linkDomains", "unifiedHidden", "notifyMuted"] as const) {
    const added = patch[field];
    if (added) patch[field] = [...new Set([...current[field], ...added])];
  }
  for (const field of ["unifiedFolders", "favoriteFolders", "hiddenFolders"] as const) {
    const added = patch[field];
    if (added) patch[field] = uniqueRefs([...current[field], ...added]);
  }
  if (patch.accountsOrder) {
    const order = [...new Set([...current.accountsOrder, ...patch.accountsOrder])];
    patch.accountsOrder = order.length > ORDER_MAX ? current.accountsOrder : order;
  }
  if (patch.workspaceNames) {
    const { private: own, business } = patch.workspaceNames;
    patch.workspaceNames = {
      private: own || current.workspaceNames.private,
      business: business || current.workspaceNames.business,
    };
  }
  if (patch.senderAppearance) patch.senderAppearance = { ...patch.senderAppearance, ...current.senderAppearance };
  if (patch.templates) patch.templates = { ...patch.templates, ...current.templates };
  return patch;
}

/**
 * How much of a transfer's settings the person wants: nothing; everything but what
 * `weakenedProtections` names; or everything.
 */
export type SettingsChoice = "none" | "safe" | "all";

/**
 * Applies the settings of a transfer (`TransferPreview.settings`) to this device, as chosen.
 * `mailboxes` are the preview's accounts, see `weakenedProtections`.
 */
export function applyReceivedSettings(
  received: unknown,
  choice: SettingsChoice = "safe",
  mailboxes: readonly ReceivedMailbox[] = [],
): void {
  if (choice === "none") return;
  const settings = useSettings.getState();
  const patch = receivedPatch(received, settings);
  if (choice !== "all") {
    // Judged by this device's settings now, which may have changed since the preview.
    for (const { setting } of weakenedProtections(received, settings, mailboxes)) delete patch[setting];
  }
  settings.update(patch);
}
