import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { backend } from "@/backend/backend";
import { playNyu, type CameoName } from "@/components/nyu/cameo";
import type {
  Account,
  Signature,
  LabelRef,
  FlagChange,
  Folder,
  ListFilter,
  MailboxView,
  Message,
  MovedMessage,
  ThreadPage,
  ThreadSummary,
  ContactRecord,
  SenderPicture,
} from "@/backend/types";
import { translate, useT } from "@/i18n";
import { inWorkspace, sharedFollowAccounts } from "@/lib/workspaces";
import { accountAddress, isUnified, scopeFor, type ListScope } from "@/lib/arrangement";
import { senderSignatures } from "@/lib/localSignatures";
import { useAccountSync } from "@/state/accountSync";
import { confirmDeleteForever } from "@/state/deleteForever";
import { useSettings } from "@/state/settings";
import { hideThreads, markGone, useHiddenThreads, withoutThreads } from "@/state/leaving";
import { toast } from "@/state/toasts";
import { announceMove } from "@/state/undo";
import { useUi } from "@/state/ui";
import { useUpdates } from "@/state/updates";
import { composeAgain } from "@/features/compose/undoSend";

export const queryKeys = {
  accounts: ["accounts"] as const,
  folders: ["folders"] as const,
  threads: ["threads"] as const,
  thread: ["thread"] as const,
  identities: ["identities"] as const,
  signatures: ["signatures"] as const,
  domainSignatures: ["domainSignatures"] as const,
  calendars: ["calendars"] as const,
  calendarEvents: ["calendarEvents"] as const,
  calendarAccounts: ["calendarAccounts"] as const,
  addressBooks: ["addressBooks"] as const,
  contacts: ["contacts"] as const,
  contactsAccounts: ["contactsAccounts"] as const,
  /** The AI assistant: where its settings live, and per scope (a UwUMail account or "device"). */
  assistScopes: ["assistScopes"] as const,
  assistFeatures: ["assistFeatures"] as const,
  assistProviders: ["assistProviders"] as const,
  assistSettings: ["assistSettings"] as const,
  assistLabels: ["assistLabels"] as const,
  assistLabelLog: ["assistLabelLog"] as const,
  assistUsage: ["assistUsage"] as const,
  /** Where the person allowed the assistant to send mail (App Review 5.1.2(i)). */
  assistConsents: ["assistConsents"] as const,
  /** What a call would take, per call and arguments (features/assist/estimate.tsx). */
  assistEstimate: ["assistEstimate"] as const,
  /** Ollama and LM Studio found on this computer. */
  assistLocalModels: ["assistLocalModels"] as const,
  /** The mail auto-labels on this device have yet to finish, and what they lately did. */
  labelActivity: ["labelActivity"] as const,
  /** The journal of the labels on this device, a page at a time. */
  labelRuns: ["labelRuns"] as const,
  /** Per mailbox on a UwUMail server: masked addresses and profile picture. */
  serverAccountFeatures: ["serverAccountFeatures"] as const,
  maskedAddresses: (accountId: string) => ["maskedAddresses", accountId] as const,
  profilePicture: (accountId: string) => ["profilePicture", accountId] as const,
  /** The people of a mailbox's server, to share calendars with. */
  calendarPeople: (accountId: string) => ["calendarPeople", accountId] as const,
  /** The photo Microsoft or Google keep for a contact. */
  contactPhoto: (id: string) => ["contactPhoto", id] as const,
  /** Sign-in codes the servers found in recent mail (features/verification). */
  verificationCodes: ["verificationCodes"] as const,
};

export function useAccounts() {
  return useQuery({ queryKey: queryKeys.accounts, queryFn: () => backend().listAccounts() });
}

/** The mailboxes on screen: all of them, or the active workspace's while private and business are apart. */
export function useVisibleAccounts() {
  const { data: accounts = [], isSuccess: loaded } = useAccounts();
  const workspaces = useSettings((s) => s.workspaces);
  const active = useSettings((s) => s.activeWorkspace);
  const businessAccounts = useSettings((s) => s.businessAccounts);
  const visible = workspaces ? inWorkspace(accounts, active, businessAccounts) : accounts;
  return {
    accounts: visible,
    loaded,
    /** For thread queries: left out while every mailbox shows, null until the mailboxes have loaded. */
    accountIds: !workspaces ? undefined : loaded ? visible.map((account) => account.id) : null,
  };
}

/**
 * What a list of `view` takes in: the mailboxes (as `useVisibleAccounts`, but the unified views
 * leave out the mailboxes hidden from them) and, for the unified inbox, the extra folders. The
 * mailboxes are null until they have loaded, when it matters.
 */
export function useListScope(view: MailboxView): {
  accountIds: string[] | undefined | null;
  includeFolderIds: string[] | undefined;
} {
  const { data: accounts = [], isSuccess: loaded } = useAccounts();
  const { accounts: visible } = useVisibleAccounts();
  const { data: folders = [] } = useFolders();
  const workspaces = useSettings((s) => s.workspaces);
  const hidden = useSettings((s) => s.unifiedHidden);
  const extra = useSettings((s) => s.unifiedFolders);
  return useMemo(() => {
    const scope = scopeFor(view, { accounts, visible, filtered: workspaces, folders, hidden, extra });
    const waits = workspaces || (isUnified(view) && hidden.length > 0);
    return { ...scope, accountIds: waits && !loaded ? null : scope.accountIds };
  }, [view, accounts, visible, workspaces, folders, hidden, extra, loaded]);
}

/** The same, right now, from what is cached (for commands, which run outside components). */
export function listScopeNow(client: QueryClient, view: MailboxView): ListScope {
  const accounts = client.getQueryData<Account[]>(queryKeys.accounts) ?? [];
  const folders = client.getQueryData<Folder[]>(queryKeys.folders) ?? [];
  const { workspaces, activeWorkspace, businessAccounts, unifiedHidden, unifiedFolders } = useSettings.getState();
  const visible = workspaces ? inWorkspace(accounts, activeWorkspace, businessAccounts) : accounts;
  return scopeFor(view, {
    accounts,
    visible,
    filtered: workspaces,
    folders,
    hidden: unifiedHidden,
    extra: unifiedFolders,
  });
}

/** Every address the mailboxes can send from. */
export function useIdentities() {
  return useQuery({ queryKey: queryKeys.identities, queryFn: () => backend().listIdentities() });
}

export function useSignatures() {
  return useQuery({ queryKey: queryKeys.signatures, queryFn: () => backend().listSignatures() });
}

/** Signatures per domain of the accounts whose UwUMail server has them (lib/localSignatures). */
export function useDomainSignatures() {
  return useQuery({ queryKey: queryKeys.domainSignatures, queryFn: () => backend().domainSignatures() });
}

/** How long the composer waits for the servers' signatures before it goes with the device's. */
export const SERVER_SIGNATURES_WAIT_MS = 2000;

/**
 * What the composer offers per sender address: own device signatures, else the server's, the
 * domain's or every domain's (lib/localSignatures). Undefined until the device's have loaded and
 * the servers' have too, or for at most SERVER_SIGNATURES_WAIT_MS (the shell asks early): a slow
 * server must not keep the default signature out of a draft the person starts typing in.
 * A server that can't be reached is left out; while a refresh runs, the last answer stands.
 */
export function useSenderSignatures(): Signature[] | undefined {
  const { t } = useT();
  const { data: signatures } = useSignatures();
  const { data: identities } = useIdentities();
  const { data: servers, isPending } = useDomainSignatures();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!isPending) return;
    const timer = setTimeout(() => setGaveUp(true), SERVER_SIGNATURES_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isPending]);
  const ready = !isPending || gaveUp;
  return useMemo(
    () =>
      signatures && ready
        ? senderSignatures(identities ?? [], signatures, servers, {
            domain: (domain) => t("compose.signatureForDomain", { domain }),
            allDomains: t("compose.signatureForAllDomains"),
          })
        : undefined,
    [signatures, identities, servers, ready, t],
  );
}

export function useFolders() {
  return useQuery({ queryKey: queryKeys.folders, queryFn: () => backend().listFolders() });
}

const PAGE_SIZE = 50;

/** `labels`: label filters (chips, `label:` in the search) that must all hold. */
export function useThreads(
  view: MailboxView,
  filter: ListFilter,
  search: string,
  labels: LabelRef[][] = [],
  enabled = true,
) {
  const conversations = useSettings((s) => s.conversations);
  const { accountIds, includeFolderIds } = useListScope(view);
  // Rows being deleted leave the list at once; what is loaded stays, so they can come back.
  const hidden = useHiddenThreads();
  const select = useCallback((data: InfiniteData<ThreadPage>) => withoutThreads(data, hidden), [hidden]);
  return useInfiniteQuery({
    queryKey: [...queryKeys.threads, view, filter, search, conversations, accountIds, includeFolderIds, labels],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      backend().listThreads({
        view,
        filter,
        search,
        conversations,
        accountIds: accountIds ?? undefined,
        includeFolderIds,
        cursor: pageParam,
        limit: PAGE_SIZE,
        labels: labels.length > 0 ? labels : undefined,
      }),
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: (previous) => previous,
    select,
    // With workspaces on, the list waits for the mailboxes instead of briefly showing none.
    enabled: enabled && accountIds !== null,
  });
}

/** A downloaded attachment. Files stay cached for the whole session. */
export function useAttachment(attachmentId: string | null) {
  return useQuery({
    queryKey: ["attachment", attachmentId],
    queryFn: () => backend().getAttachment(attachmentId!),
    enabled: attachmentId !== null,
    staleTime: Infinity,
    retry: false,
  });
}

/**
 * The query key of an address's picture: one per address, whatever its case, and one per kind of
 * lookup (everything, or only what is known without asking another server).
 */
export function senderPictureKey(email: string, local: boolean) {
  return ["senderPicture", email.trim().toLowerCase(), local ? "local" : "all"] as const;
}

/** How often pictures changed this session; after a change the engine asks again past its memory. */
let pictureRound = 0;

/** Every avatar asks again, e.g. after a contact's photo changed. */
export function refreshSenderPictures(client: QueryClient) {
  pictureRound += 1;
  return client.invalidateQueries({ queryKey: ["senderPicture"] });
}

/** Photos inside a contact card that an avatar may show: pictures as data, not too big. */
const CONTACT_PHOTO = /^data:image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)[;,]/i;
const MAX_CONTACT_PHOTO = 3 * 1024 * 1024;

/** The contacts' own photos by lowercase address, worked out once per loaded list. */
const contactPhotos = new WeakMap<readonly ContactRecord[], Map<string, string>>();

/**
 * The own photo of the contact with this address, from the contacts already loaded. Linked
 * (https:) photos are left out: the server or the contact view fetches those, never an avatar.
 */
export function contactPhotoFor(contacts: readonly ContactRecord[] | undefined, address: string): string | null {
  if (!contacts) return null;
  let photos = contactPhotos.get(contacts);
  if (!photos) {
    photos = new Map();
    for (const contact of contacts) {
      const photo = contact.photo;
      if (contact.isGroup || !photo || photo.length > MAX_CONTACT_PHOTO || !CONTACT_PHOTO.test(photo)) continue;
      for (const entry of contact.emails) {
        const key = entry.address.trim().toLowerCase();
        if (key && !photos.has(key)) photos.set(key, photo);
      }
    }
    contactPhotos.set(contacts, photos);
  }
  return photos.get(address.trim().toLowerCase()) ?? null;
}

/**
 * The picture for an address, asked once per address per session however many avatars show it:
 * the photo of a contact already loaded (no address book is loaded just for this), else what the
 * engine finds (with a UwUMail server a person's own picture first, then a company's logo). With
 * pictures for company senders off, only people's pictures that need no other server.
 */
export function useSenderPicture(email: string): SenderPicture | null {
  const everywhere = useSettings((s) => s.senderPictures);
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  const valid = at > 0 && at < address.length - 1 && address.length <= 320;
  // The contacts as far as they are loaded, like useLoadedContacts: never loaded for an avatar.
  const { data: contacts } = useQuery({
    queryKey: queryKeys.contacts,
    queryFn: () => backend().contacts(),
    enabled: false,
  });
  const own = valid ? contactPhotoFor(contacts, address) : null;
  const { data } = useQuery({
    queryKey: senderPictureKey(address, !everywhere),
    queryFn: () => backend().getSenderPicture(address, { local: !everywhere, fresh: pictureRound > 0 }),
    enabled: valid && own === null,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
  });
  if (own) return { url: own, kind: "photo" };
  if (!data) return null;
  // Logos and website icons only while pictures for company senders are on.
  return everywhere || data.kind === "photo" ? data : null;
}

/** Main domain of a company address; null for people at mail providers. */
export function useCompanyDomain(email: string) {
  const { data } = useQuery({
    queryKey: ["companyDomain", email.toLowerCase()],
    queryFn: () => backend().companyDomain(email),
    staleTime: Infinity,
    retry: false,
  });
  return data ?? null;
}

export function useThread(threadId: string | null) {
  const conversations = useSettings((s) => s.conversations);
  return useQuery({
    queryKey: [...queryKeys.thread, threadId, conversations],
    queryFn: () => backend().getThread(threadId!, conversations),
    enabled: threadId !== null,
  });
}

/** Lists, conversations and folder counts load again after mail changed. */
function invalidateMail(client: QueryClient) {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.threads }),
    client.invalidateQueries({ queryKey: queryKeys.thread }),
    client.invalidateQueries({ queryKey: queryKeys.folders }),
  ]);
}

/** Whether all these messages lie in their mailbox's trash, where deleting means for good. */
export function inTrash(messages: Pick<Message, "folderId">[], folders: Folder[]) {
  return (
    messages.length > 0 &&
    messages.every((message) => folders.find((folder) => folder.id === message.folderId)?.role === "trash")
  );
}

/** A conversation that goes away hands the selection to the next one, or closes if it was the last. */
export function leaveThread(threadId: string) {
  const ui = useUi.getState();
  if (ui.selectedThreadId === threadId) ui.selectRelative(1);
  if (useUi.getState().selectedThreadId === threadId) ui.selectThread(null);
}

/** Closes the conversation if it is the open one: where the reader's own buttons lead. */
export function closeThread(threadId: string) {
  if (useUi.getState().selectedThreadId === threadId) useUi.getState().selectThread(null);
}

/** Takes the ticks off these rows. */
function untick(threadIds: string[]) {
  const { checkedThreadIds, setCheckedThreadIds } = useUi.getState();
  setCheckedThreadIds(checkedThreadIds.filter((id) => !threadIds.includes(id)));
}

/**
 * Several conversations going at once: the open one hands the selection on past all of them (in
 * list order), and their ticks go.
 */
function leaveThreads(threadIds: string[]) {
  for (const id of useUi.getState().visibleThreadIds) if (threadIds.includes(id)) leaveThread(id);
  untick(threadIds);
}

/**
 * Whether the list may show these rows' mail lying in a trash folder: in a trash folder itself, or
 * as single mails (`m:`) of one the unified inbox takes in. A conversation's row outside the trash
 * never holds trashed mail.
 */
function mayShowTrash(client: QueryClient, threadIds: string[]) {
  const { view } = useUi.getState();
  const extra = threadIds.some((id) => id.startsWith("m:")) ? listScopeNow(client, view).includeFolderIds : undefined;
  const shown = view.kind === "folder" ? [view.folderId] : (extra ?? []);
  const folders = client.getQueryData<Folder[]>(queryKeys.folders) ?? [];
  return folders.some((folder) => folder.role === "trash" && shown.includes(folder.id));
}

/** The unread counts drop right away; the next load of the folders corrects them either way. */
async function countOut(client: QueryClient, messages: Message[]) {
  await client.cancelQueries({ queryKey: queryKeys.folders });
  client.setQueryData<Folder[]>(queryKeys.folders, (folders) =>
    folders?.map((folder) => {
      const gone = messages.filter((message) => message.folderId === folder.id && !message.flags.seen).length;
      return gone > 0 ? { ...folder, unread: Math.max(0, folder.unread - gone) } : folder;
    }),
  );
}

/** After a deletion went through: no list asked for or kept from before may bring the rows back. */
async function forgetThreads(client: QueryClient, threadIds: string[]) {
  await client.cancelQueries({ queryKey: queryKeys.threads });
  const gone = new Set(threadIds);
  // Other queries share the key's start (the Snoozed folder's headers); they have no pages.
  client.setQueriesData<InfiniteData<ThreadPage>>({ queryKey: queryKeys.threads }, (data) =>
    data?.pages ? withoutThreads(data, gone) : data,
  );
}

/**
 * Deletes the mail of `source`: the messages, or what looks them up. The rows in `threadIds` leave
 * the screen at once, even before the mail is looked up unless Nyu may ask; where she asks, only
 * after the answer. They come back when it fails. `leave` runs as the mail leaves.
 */
async function deleteMail(
  client: QueryClient,
  threadIds: string[],
  source: Message[] | (() => Promise<Message[]>),
  leave: () => void,
) {
  const refresh = () => invalidateMail(client);
  const fail = (error: unknown) => {
    toast(error instanceof Error ? error.message : String(error), "error");
    return false;
  };
  let show: (() => void) | undefined;
  const take = () => {
    leave();
    show = hideThreads(threadIds);
  };
  // Mail at hand, or rows Nyu may ask about, are checked before anything goes.
  const early = typeof source === "function" && !mayShowTrash(client, threadIds);
  if (early) take();
  let messages: Message[];
  let forever: boolean;
  try {
    messages = typeof source === "function" ? await source() : source;
    const folders = await client.ensureQueryData({
      queryKey: queryKeys.folders,
      queryFn: () => backend().listFolders(),
    });
    forever = inTrash(messages, folders);
  } catch (error) {
    show?.();
    return fail(error);
  }
  if (forever) {
    // While the question is open, the rows show.
    show?.();
    if (!(await confirmDeleteForever(messages.length))) return false;
  }
  if (forever || !early) take();
  const ids = messages.map((message) => message.id);
  try {
    await countOut(client, messages);
    if (forever) {
      const count = await backend().deleteForever(ids);
      markGone(threadIds);
      toast(translate("toast.deletedForever", { count }), "success");
      playNyu("deleted");
    } else {
      const moved = await backend().trash(ids);
      // Undoing brings the rows back into kept results too.
      const comeBack = markGone(threadIds);
      announceMove(moved, translate("toast.trashed"), refresh, comeBack);
      playNyu("trashed");
    }
    await forgetThreads(client, threadIds);
    return true;
  } catch (error) {
    return fail(error);
  } finally {
    show?.();
    await refresh();
  }
}

/**
 * Moves the open conversation into the trash, with undo. Mail that already lies there goes for
 * good, but only after Nyu asked. Its row goes and `leave` runs before the server answers.
 * Resolves whether the mail went.
 */
export function trashMail(client: QueryClient, threadId: string, messages: Message[], leave: () => void) {
  return deleteMail(client, [threadId], messages, () => {
    leave();
    untick([threadId]);
  });
}

/** The same for whole conversations picked in a list, whose rows go before the mail is looked up. */
export function trashThreads(client: QueryClient, threadIds: string[], load: () => Promise<Message[]>) {
  return deleteMail(client, threadIds, load, () => leaveThreads(threadIds));
}

/**
 * Moves whole conversations picked in a list (archive, spam), with undo. Their rows leave the
 * screen at once, even before the mail is looked up, and come back when that fails. `move` gets
 * the ids of the messages and moves them. Resolves whether the mail went.
 */
export async function moveThreads(
  client: QueryClient,
  threadIds: string[],
  load: () => Promise<Message[]>,
  move: (messageIds: string[]) => Promise<MovedMessage[]>,
  success: string,
  cameo?: CameoName,
) {
  const refresh = () => invalidateMail(client);
  leaveThreads(threadIds);
  const show = hideThreads(threadIds);
  try {
    const messages = await load();
    const moved = await move(messages.map((message) => message.id));
    // Undoing brings the rows back into kept results too.
    const comeBack = markGone(threadIds);
    announceMove(moved, success, refresh, comeBack);
    if (cameo) playNyu(cameo);
    await forgetThreads(client, threadIds);
    return true;
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
    return false;
  } finally {
    show();
    await refresh();
  }
}

/** The rows among `threadIds` that a loaded list shows with mail of this mailbox only. */
function rowsOnlyOf(client: QueryClient, threadIds: string[], accountId: string) {
  const rows = client
    .getQueriesData<InfiniteData<ThreadPage>>({ queryKey: queryKeys.threads })
    .flatMap(([, data]) => data?.pages?.flatMap((page) => page.threads) ?? []);
  return threadIds.filter((id) => rows.find((row) => row.id === id)?.accountIds.every((each) => each === accountId));
}

/**
 * Rows dragged onto a trash folder: their mail of that mailbox moves there, with undo. Rows with
 * only such mail leave the screen at once and come back when it fails. This never deletes for good,
 * so nothing is asked.
 */
export async function dropOnTrash(
  client: QueryClient,
  threadIds: string[],
  load: () => Promise<Message[]>,
  trash: Folder,
  name: string,
) {
  const refresh = () => invalidateMail(client);
  // Rows a list may show from a trash folder stay until the server answered.
  const going = mayShowTrash(client, threadIds) ? [] : rowsOnlyOf(client, threadIds, trash.accountId);
  let show: (() => void) | undefined;
  if (going.length > 0) {
    leaveThreads(going);
    show = hideThreads(going);
  }
  try {
    const here = (await load()).filter((message) => message.accountId === trash.accountId);
    if (here.length === 0) {
      toast(translate("move.mixedAccounts"), "error");
      return;
    }
    useUi.getState().setCheckedThreadIds([]);
    await countOut(
      client,
      here.filter((message) => message.folderId !== trash.id),
    );
    const ids = here.map((message) => message.id);
    announceMove(await backend().moveMessages(ids, trash.id), translate("toast.moved", { folder: name }), refresh);
    await forgetThreads(client, going);
  } catch (error) {
    toast(error instanceof Error ? error.message : String(error), "error");
  } finally {
    show?.();
    await refresh();
  }
}

/** Actions on messages with cache invalidation and friendly feedback. */
export function useMessageActions() {
  const { t } = useT();
  const client = useQueryClient();
  const invalidate = () => invalidateMail(client);

  const run = async (action: () => Promise<void>, success?: string) => {
    try {
      await action();
      if (success) toast(success, "success");
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    } finally {
      await invalidate();
    }
  };

  /** Moves mail and offers to put it back (also with "z"). */
  const moveWithUndo = async (move: () => Promise<MovedMessage[]>, success: string, cameo?: CameoName) => {
    try {
      announceMove(await move(), success, invalidate);
      if (cameo) playNyu(cameo);
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
      return false;
    } finally {
      await invalidate();
    }
  };

  return {
    setFlags: (ids: string[], change: FlagChange) => run(() => backend().setFlags(ids, change)),
    archive: (ids: string[]) => moveWithUndo(() => backend().archive(ids), t("toast.archived"), "archived"),
    /** Into the trash, or out of it for good after asking; see `trashMail`. */
    trash: (threadId: string, messages: Message[], leave: () => void) => trashMail(client, threadId, messages, leave),
    move: (ids: string[], folder: { id: string; name: string }) =>
      moveWithUndo(() => backend().moveMessages(ids, folder.id), t("toast.moved", { folder: folder.name })),
    spam: (ids: string[], spam: boolean) =>
      moveWithUndo(() => backend().markSpam(ids, spam), t(spam ? "toast.markedSpam" : "toast.markedNotSpam")),
    refresh: () => run(() => backend().syncNow()),
  };
}

/** Actions on a whole thread straight from the list, without opening it first. */
export function useThreadActions() {
  const client = useQueryClient();
  const actions = useMessageActions();

  const messagesOf = async (thread: ThreadSummary) => {
    const { conversations } = useSettings.getState();
    const detail = await client.fetchQuery({
      queryKey: [...queryKeys.thread, thread.id, conversations],
      queryFn: () => backend().getThread(thread.id, conversations),
    });
    return detail.messages;
  };
  const withMessages = async (thread: ThreadSummary, act: (messages: Message[]) => Promise<unknown>) => {
    try {
      await act(await messagesOf(thread));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
    }
  };
  const ids = (messages: Message[]) => messages.map((message) => message.id);

  return {
    archive: (thread: ThreadSummary) =>
      withMessages(thread, (messages) => {
        leaveThread(thread.id);
        return actions.archive(ids(messages));
      }),
    /** Into junk (and the filter learns where the server does), or back out of it with `spam` false. */
    spam: (thread: ThreadSummary, spam: boolean) =>
      withMessages(thread, (messages) => {
        leaveThread(thread.id);
        return actions.spam(ids(messages), spam);
      }),
    trash: (thread: ThreadSummary) => trashThreads(client, [thread.id], () => messagesOf(thread)),
    toggleRead: (thread: ThreadSummary) =>
      withMessages(thread, (messages) => {
        if (thread.unreadCount > 0) return actions.setFlags(ids(messages), { seen: true });
        // An open thread would mark itself as read again right away.
        if (useUi.getState().selectedThreadId === thread.id) useUi.getState().selectThread(null);
        return actions.setFlags(ids(messages.slice(-1)), { seen: false });
      }),
    toggleFlag: (thread: ThreadSummary) =>
      withMessages(thread, (messages) => actions.setFlags(ids(messages), { flagged: !thread.flagged })),
  };
}

/**
 * Tells the app shell how to look for updates. Mount once, at the root: the shell waits for this
 * before its first automatic check, and it has to come before setup is finished too, or an app that
 * never got past setup would never hear of the version that fixes it.
 */
export function useUpdateSettings() {
  const updateChannel = useSettings((s) => s.updateChannel);
  const updateChecks = useSettings((s) => s.updateChecks);

  useEffect(() => {
    void backend().setUpdateChannel(updateChannel);
  }, [updateChannel]);

  useEffect(() => {
    void backend().setUpdateChecks(updateChecks);
  }, [updateChecks]);
}

/**
 * The labels' activity and journal load again. A query's first load would also answer for an event
 * that arrives while it runs, with what it may have read before: it is called off first.
 */
function reloadLabelRuns(client: QueryClient) {
  for (const queryKey of [queryKeys.labelActivity, queryKeys.labelRuns]) {
    void client.cancelQueries({ queryKey, predicate: (query) => query.state.data === undefined });
    void client.invalidateQueries({ queryKey });
  }
}

/** Keeps queries fresh when the engine reports changes. Mount once. */
export function useBackendEvents() {
  const client = useQueryClient();
  const { t } = useT();
  const runInBackground = useSettings((s) => s.runInBackground);
  const privacyProxy = useSettings((s) => s.privacyProxy);
  const { data: accounts } = useAccounts();
  const businessAccounts = useSettings((s) => s.businessAccounts);

  // Shared mailboxes, found ones too, show in their account's workspace.
  useEffect(() => {
    if (!accounts) return;
    const following = sharedFollowAccounts(accounts, businessAccounts);
    if (following !== businessAccounts) useSettings.setState({ businessAccounts: [...following] });
  }, [accounts, businessAccounts]);

  useEffect(() => {
    void backend().setRunInBackground(runInBackground);
  }, [runInBackground]);

  const notifyShowContent = useSettings((s) => s.notifyShowContent);
  const notifyMuted = useSettings((s) => s.notifyMuted);
  const codeOnLockScreen = useSettings((s) => s.notifyCodeOnLockScreen);
  const quietHours = useSettings((s) => s.quietHours);
  // Muted mailboxes are named by address in the settings and by id where the shell rings.
  const mutedAccounts = useMemo(() => {
    const muted = new Set(notifyMuted);
    return (accounts ?? []).filter((account) => muted.has(accountAddress(account))).map((account) => account.id);
  }, [accounts, notifyMuted]);
  const mutedKey = mutedAccounts.join("\n");
  useEffect(() => {
    void backend()
      .setNotificationPrefs({
        showContent: notifyShowContent,
        newMail: t("push.notification.newMail"),
        hidden: t("push.notification.hidden"),
        many: t("push.notification.many", { n: "{n}" }),
        mutedAccounts: mutedKey ? mutedKey.split("\n") : [],
        quietHours: quietHours.enabled ? { from: quietHours.from, to: quietHours.to, days: quietHours.days } : null,
        codeTitle: t("codes.notification.title"),
        linkTitle: t("codes.notification.linkTitle"),
        copyCode: t("codes.notification.copy"),
        codeOnLockScreen,
      })
      .catch(() => {});
  }, [notifyShowContent, t, mutedKey, quietHours, codeOnLockScreen]);

  // Remote pictures wait for this before they go anywhere. A kept address was checked when it was
  // saved; should the app still turn it down, they stay away rather than leave without it.
  useEffect(() => {
    void backend()
      .setPrivacyProxy(privacyProxy)
      .catch(() => {});
  }, [privacyProxy]);

  // Signatures that came from another device through the settings sync.
  useEffect(
    () =>
      useAccountSync.subscribe((state, previous) => {
        if (state.signaturesTaken !== previous.signaturesTaken) {
          void client.invalidateQueries({ queryKey: queryKeys.signatures });
        }
      }),
    [client],
  );

  useEffect(() => {
    void backend()
      .updateStatus()
      .then((update) => update && useUpdates.getState().setReady(update));
  }, []);

  useEffect(() => {
    // A mailto: link opened UwUMail, now or while it was already running.
    const openMailto = async () => {
      const draft = await backend().takeMailto();
      if (draft) useUi.getState().openCompose({ mode: "new", ...draft });
    };
    void openMailto();
    return backend().subscribe((event) => {
      switch (event.type) {
        case "compose:mailto":
          void openMailto();
          break;
        case "update:ready":
          useUpdates.getState().setReady({ version: event.version, notes: event.notes });
          break;
        case "mail:changed":
          // The journal of the labels shows each mail's thread and subject, while it is stored.
          reloadLabelRuns(client);
          void client.invalidateQueries({ queryKey: queryKeys.threads });
          // The open conversation too: a reply or a draft may have joined it. Unchanged data keeps its objects.
          void client.invalidateQueries({ queryKey: queryKeys.thread });
          void client.invalidateQueries({ queryKey: queryKeys.folders });
          void client.invalidateQueries({ queryKey: queryKeys.verificationCodes });
          break;
        case "send:done":
          toast(t("toast.sent"), "success", "sent");
          void client.invalidateQueries({ queryKey: queryKeys.threads });
          break;
        case "send:failed":
          toast(
            t(event.held ? "toast.sendFailedHeld" : "toast.sendFailedKept", { reason: event.reason }),
            "error",
            undefined,
            {
              duration: 15_000,
              action: { label: t("toast.open"), run: () => composeAgain(event.message) },
            },
          );
          void client.invalidateQueries({ queryKey: queryKeys.threads });
          break;
        case "mail:received":
          toast(t("toast.newMail", { count: event.messageIds.length }), "info");
          // The engine asked for the new mail's codes before it said the mail came.
          void client.invalidateQueries({ queryKey: queryKeys.verificationCodes });
          break;
        case "account:status":
          void client.invalidateQueries({ queryKey: queryKeys.accounts });
          break;
        case "accounts:changed":
          // A removed mailbox takes its passes with it.
          reloadLabelRuns(client);
          void client.invalidateQueries({ queryKey: queryKeys.accounts });
          void client.invalidateQueries({ queryKey: queryKeys.folders });
          void client.invalidateQueries({ queryKey: queryKeys.identities });
          void client.invalidateQueries({ queryKey: queryKeys.serverAccountFeatures });
          void client.invalidateQueries({ queryKey: queryKeys.verificationCodes });
          break;
        case "calendar:changed":
          void client.invalidateQueries({ queryKey: queryKeys.calendars });
          void client.invalidateQueries({ queryKey: queryKeys.calendarEvents });
          void client.invalidateQueries({ queryKey: queryKeys.calendarAccounts });
          void client.invalidateQueries({ queryKey: ["calendarsAvailable"] });
          void client.invalidateQueries({ queryKey: ["birthdayFeatures"] });
          break;
        case "contacts:changed":
          void client.invalidateQueries({ queryKey: queryKeys.addressBooks });
          void client.invalidateQueries({ queryKey: queryKeys.contacts });
          void client.invalidateQueries({ queryKey: queryKeys.contactsAccounts });
          void client.invalidateQueries({ queryKey: ["contactsAvailable"] });
          void client.invalidateQueries({ queryKey: ["contactPhoto"] });
          // A contact's photo comes first among the pictures for their addresses.
          void refreshSenderPictures(client);
          // Birthdays calendars are made from the contacts.
          void client.invalidateQueries({ queryKey: queryKeys.calendars });
          void client.invalidateQueries({ queryKey: queryKeys.calendarEvents });
          break;
        case "labeling:changed":
          reloadLabelRuns(client);
          break;
        case "assist:changed":
          // An undone or deleted label shows in the journal too.
          reloadLabelRuns(client);
          for (const key of [
            queryKeys.assistScopes,
            queryKeys.assistFeatures,
            queryKeys.assistProviders,
            queryKeys.assistSettings,
            queryKeys.assistLabels,
            queryKeys.assistLabelLog,
            queryKeys.assistUsage,
            queryKeys.assistConsents,
            // Another provider or model changes what a call would take.
            queryKeys.assistEstimate,
            queryKeys.assistLocalModels,
          ]) {
            void client.invalidateQueries({ queryKey: key });
          }
          // Labels set on new mail show in the list.
          if (event.accountId) void client.invalidateQueries({ queryKey: queryKeys.threads });
          break;
      }
    });
  }, [client, t]);
}

export function flattenThreads(pages: { threads: ThreadSummary[] }[] | undefined): ThreadSummary[] {
  return pages?.flatMap((page) => page.threads) ?? [];
}
