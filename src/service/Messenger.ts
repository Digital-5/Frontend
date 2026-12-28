import { call } from '../crypto/engine';
import type { StoredKey } from '../crypto/core';
import type { PublicKeyUpload, SafetyNumberQrResult } from 'signal-protocol-react-lib';
import * as api from './api';
import { DeliveryDeniedError } from './DeliveryDenied';
import { PROFILE_LIMITS } from './profileLimits';
import { textOutbox, entries as textEntries, identityTag, type Outcome } from './TextOutbox';
import { DEVICE_ID, getApiUrl } from './config';
import * as Local from './LocalStore';
import * as Store from './StoreKeys';
import * as Protocol from './PhotoProtocol';
import * as Reply from './ReplyProtocol';
import * as Photos from './PhotoApi';
import { exportHistory, importHistory } from './TransferHistory';
import { newTransferSecret, openHistory, safetyCode, sealHistory, transferQr, type TransferTarget } from './TransferProtocol';
import { committed, updateFile, readMedia, writeMedia, matches, wipeChatFiles } from './ChatFiles';
import { jobs, editJobs, putOut, mediaKey, uploadKey, pack, unpack, scope, type Incoming, type Outgoing, type PhotoView } from './PhotoJobs';
import * as OfflineQueue from './OfflineQueue';

export type { ReplyOwner, ReplyRef } from './ReplyProtocol';
export type { SafetyNumberQrResult } from 'signal-protocol-react-lib';

const ONE_TIME_TARGET = 10;
// Refill to ONE_TIME_TARGET once the server-side pool drops below this.
const ONE_TIME_LOW_WATERMARK = 5;
const TOKEN_TTL_SECONDS = 600;
// Earlier sessions kept per peer, so messages sent on a session that crossed with ours still decrypt.
const ARCHIVED_SESSIONS = 3;

export type Account = { userId: string; username: string };

/** Editable profile details, kept only on this device. The username is not part of it and cannot change. */
export type Profile = { displayName: string; status: string };
export { PROFILE_LIMITS };

export type Contact = {
  userId: string;
  name: string;
  username?: string;
  /** Legacy per-key fingerprint used internally for identity-change pinning. */
  fingerprint?: string;
  /** Peer's base64 EncodeEC public identity key for computing the symmetric safety number. */
  remoteIdentityKey?: string;
  /** Cached symmetric 60-digit (12x5) decimal safety number for this conversation. */
  safetyNumber?: string;
  /** Cached privacy-preserving QR URI ("D5:sn:1:...") for this conversation. */
  safetyNumberQr?: string;
  /** A replacement identity always requires an explicit match before sending. */
  trustRequired?: boolean;
  trustRevision?: number; // invalidates a comparison across a mismatch or another rotation
  verifiedFingerprint?: string;
  /** Don't offer the last known code for comparison after the relay rejected it. */
  rejectedFingerprint?: string;
  /** When this device last observed a different identity. */
  identityChangedAt?: number;
  lastMessage: string;
  updatedAt: number;
  unread: number;
};

// Deleting the chat removes its profile, not the session, identity barrier or key index.
type StoredContact = Contact & { sessionOnly?: true; lastInboxId?: number };

export type ChatMessage = {
  id: string;
  /** Relay-assigned envelope ID (as string), shared between sender and recipient for cross-device references. */
  wireId?: string;
  text: string;
  isSent: boolean;
  timestamp: number;
  photo?: PhotoView;
  caption?: string;
  replyTo?: Reply.ReplyRef;
  pending?: boolean;
  queued?: boolean;
  failed?: boolean;
  textOutcome?: Exclude<Outcome, 'held' | 'sent'>;
  held?: boolean;
  cancelled?: boolean;
  /** System notice instead of a chat message. */
  kind?: 'identity-changed';
  /** For identity-changed notices: internal peer fingerprint for pinning/deduplication. */
  fingerprint?: string;
  /** For identity-changed notices: symmetric 60-digit decimal safety number at the time of the change. */
  safetyNumber?: string;
  failureReason?: 'deliveryDenied' | 'prekeyUnavailable' | 'inboxFull';
  /** A denied prekey lookup allocated neither an envelope nor a ratchet step. */
  prekeyDenied?: boolean;
  retryExact?: boolean;
};

// Legacy transfer holds (migration only; never replay their plaintext).
type HeldText = { peer: string; id: string };

type Counters = { ec: number; kem: number };

// SecureStore keys (only [A-Za-z0-9._-] allowed) hold private key material.
// Chats, contacts and bookkeeping live in the faster LocalStore.
const K = {
  account: 'account',
  erasure: 'account_erasure',
  identity: 'identity',
  counters: 'counters',
  contacts: 'contacts',
  processed: 'processed',
  signed: (id: number) => `spk_${id}`,
  kem: (id: number) => `kem_${id}`,
  otk: (id: number) => `opk_${id}`,
  session: (peer: string) => `session_${peer}`,
  crossed: (peer: string) => `crossed_${peer}`,
  archived: (peer: string, i: number) => `sessionold_${peer}_${i}`,
  outbox: 'outbox',
  profile: 'profile',
  pendingRegistration: 'pendingRegistration',
  invitation: 'invitation',
  pendingTransfer: 'pendingTransfer',
  outgoingMove: 'outgoingMove',
  chat: (peer: string) => `chat_${peer}`,
};

// Serialises all operations touching ratchet state (spec: one operation per session at a time).
let queue: Promise<unknown> = Promise.resolve();
let accountGeneration = 0;
let erasingAccount: boolean | undefined;
let erasure: Promise<void> | undefined;
async function erasurePhase() {
  const phase = await Store.getValue(K.erasure);
  if (phase !== null && phase !== 'keys' && phase !== 'files') throw new Error('Invalid account cleanup state');
  return phase;
}

async function erasurePending() {
  if (erasingAccount === undefined) {
    const marker = await erasurePhase();
    erasingAccount ??= marker !== null;
  }
  return erasingAccount;
}

function checkAccount(generation: number) {
  if (erasingAccount || generation !== accountGeneration) throw new Error('Account no longer active');
}
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}
function exclusive<T>(task: () => Promise<T>, generation = accountGeneration): Promise<T> {
  return enqueue(async () => {
    checkAccount(generation);
    const account = await getAccount();
    if (account) await recoverCommits(account.userId);
    return task();
  });
}

type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const queueListeners = new Set<Listener>();
export function onQueueChange(listener: Listener): () => void {
  queueListeners.add(listener);
  return () => { queueListeners.delete(listener); };
}
const notifyQueueChange = () => {
  queueListeners.forEach((l) => l());
};
export async function hasPendingQueue(): Promise<boolean> {
  if (await erasurePending()) return false;
  const account = await getAccount();
  if (!account) return false;
  return OfflineQueue.hasQueuedItems(account.userId);
}
// Coalesce bursts of changes into a single UI refresh.
let notifyScheduled = false;
const notify = () => {
  if (notifyScheduled) return;
  notifyScheduled = true;
  setTimeout(() => {
    notifyScheduled = false;
    listeners.forEach((l) => l());
  }, 0);
};

let identityCache: string | null = null;
let accountCache: Account | null = null;
let tokenCache: { userId: string; expiresAt: number; token: Promise<string> } | null = null;
const sessionCache = new Map<string, string | null>();

async function getIdentity(): Promise<string> {
  const generation = accountGeneration;
  if (await erasurePending()) throw new Error('Erasing local account');
  if (!identityCache) {
    const raw = await Store.getValue(K.identity);
    checkAccount(generation);
    if (!raw) throw new Error('No identity stored');
    identityCache = raw;
  }
  return identityCache;
}

async function authToken(): Promise<string> {
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  if (!tokenCache || tokenCache.userId !== account.userId || Date.now() >= tokenCache.expiresAt) {
    const token = getIdentity().then((identity) =>
      call('authToken', { identity, userId: account.userId, ttlSeconds: TOKEN_TTL_SECONDS }));
    tokenCache = { userId: account.userId, expiresAt: Date.now() + (TOKEN_TTL_SECONDS - 60) * 1000, token };
    void token.catch(() => {
      if (tokenCache?.token === token) tokenCache = null;
    });
  }
  return tokenCache.token;
}

export async function getAccount(): Promise<Account | null> {
  if (await erasurePending()) return null;
  if (!accountCache) {
    const generation = accountGeneration;
    const raw = await Store.getValue(K.account);
    if (erasingAccount || generation !== accountGeneration) return null;
    accountCache = raw === null ? null : (JSON.parse(raw) as Account);
  }
  return accountCache;
}

const saveKeys = async (keys: StoredKey[], name: (id: number) => string) => {
  for (const k of keys) await Store.saveValue(name(k.id), k.value);
};

// Generates all key material and saves the private half locally.
async function createKeys() {
  const keys = await call('register', { oneTimeCount: ONE_TIME_TARGET });
  await Store.saveValue(K.identity, keys.identity);
  await Store.saveValue(K.signed(keys.signedPreKey.id), keys.signedPreKey.value);
  await Store.saveValue(K.kem(keys.lastResort.id), keys.lastResort.value);
  await saveKeys(keys.oneTimePreKeys, K.otk);
  await saveKeys(keys.oneTimeKemPreKeys, K.kem);
  await Local.write(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET } satisfies Counters);
  return keys;
}

type Signup = { username: string; inviteCode: string };
type PendingRegistration = Signup & { registrationId: string; relay: string; upload: PublicKeyUpload };
const readRegistration = () => Local.read<PendingRegistration | null>(K.pendingRegistration, null);

export async function getPendingUsername(): Promise<string | undefined> {
  const pending = await readRegistration();
  if (!pending) return undefined;
  if (!await getAccount()) return pending.username;
  // A crash after saving the UUID must not send a second registration.
  await Local.write(K.pendingRegistration, null);
}

export class SignupServerChanged extends Error {}

function submitRegistration(input?: Signup): Promise<Account> {
  return enqueue(async () => {
    if (await erasurePending()) throw new Error('Erasing local account');
    if (await getAccount()) throw new Error('This phone already has an account.');
    let pending = await readRegistration();
    if (!pending) {
      if (!input) throw new Error('No pending registration.');
      if ((await readTransfer())?.staged) throw new Error('Finish the pending phone move first.');
      const relay = getApiUrl();
      await Local.write(K.pendingTransfer, null);
      const { upload } = await createKeys();
      pending = { ...input, upload, registrationId: Protocol.newPhotoId(), relay };
      // LocalStore commits the entire encrypted upload and code before the first POST.
      await Local.write(K.pendingRegistration, pending);
    } else if (input && (input.username !== pending.username || input.inviteCode !== pending.inviteCode)) {
      throw new Error('Finish the pending registration first.');
    }
    const identity = await Store.getValue(K.identity);
    if (!identity) throw new Error('Missing registration identity.');
    if (pending.relay !== getApiUrl()) throw new SignupServerChanged('Restore the original server in Settings.');
    const { username, upload, inviteCode, registrationId } = pending;
    let userId: string;
    try {
      userId = await api.register(username, upload, inviteCode, registrationId);
    } catch (error) {
      // Only a definite rejection allows different account data on the next attempt.
      if (error instanceof api.ApiError && (error.status === 400 || error.status === 409)) {
        await Local.write(K.pendingRegistration, null);
      }
      throw error;
    }
    const account = { userId, username };
    await Store.saveValue(K.account, JSON.stringify(account));
    identityCache = identity;
    accountCache = account;
    tokenCache = null;
    await Local.write(K.pendingRegistration, null);
    return account;
  });
}

export const register = (username: string, inviteCode: string) => submitRegistration({ username, inviteCode });
export const retryRegistration = () => submitRegistration();
export const refreshAccess = async () => api.accountAccess(await authToken());

export async function claimInvite(inviteCode: string): Promise<api.AccountAccess> {
  // A previous claim may have succeeded even if this phone missed the response.
  const before = await refreshAccess();
  if (!before.canClaimInvite) return before;
  try {
    await api.claimInvite(await authToken(), inviteCode);
  } catch (error) {
    if (error instanceof api.ApiError && (error.status === 400 || error.status === 429)) throw error;
    const current = await refreshAccess();
    if (!current.canClaimInvite) return current;
    throw error;
  }
  return refreshAccess();
}

type DeviceInvitation = api.Invitation & { relay: string; owner: string };
const visibleInvitation = ({ inviteCode, expiresAt }: api.Invitation) => ({ inviteCode, expiresAt });

async function deviceInvitation() {
  const raw = await Store.getValue(K.invitation);
  if (!raw) return null;
  const invite: DeviceInvitation = JSON.parse(raw);
  if (invite.owner !== await selfId() || invite.relay !== getApiUrl()) return null;
  if (invite.expiresAt > Date.now()) return invite;
  await Store.deleteValue(K.invitation);
  return null;
}

export function loadInvitation() {
  return enqueue(async () => {
    const invite = await deviceInvitation();
    return invite && visibleInvitation(invite);
  });
}

export function createInvitation() {
  return enqueue(async () => {
    const owner = await selfId();
    const token = await authToken();
    const relay = getApiUrl();
    const invite = await api.createInvitation(token);
    try {
      await Store.saveValue(K.invitation, JSON.stringify({ ...invite, relay, owner } satisfies DeviceInvitation));
    } catch (error) {
      if (relay === getApiUrl()) await api.revokeInvitation(token, invite.revocationSecret);
      throw error;
    }
    if (relay !== getApiUrl() || erasingAccount) throw new Error('The active account changed.');
    return visibleInvitation(invite);
  });
}

export function cancelInvitation() {
  return enqueue(async () => {
    const token = await authToken();
    const invite = await deviceInvitation();
    if (!invite) throw new Error('No current invitation on this device.');
    await api.revokeInvitation(token, invite.revocationSecret);
    await Store.deleteValue(K.invitation);
  });
}

let contactEdits: Promise<unknown> = Promise.resolve();
let pendingContactsSnapshot: StoredContact[] | null = null;
const loadContacts = async () => pendingContactsSnapshot ?? Local.read<StoredContact[]>(K.contacts, []);
const loadContact = async (peer: string) => (await loadContacts()).find(c => c.userId === peer);

export async function getContacts(): Promise<Contact[]> {
  const generation = accountGeneration;
  if (await erasurePending()) throw new Error('Erasing local account');
  const contacts = await loadContacts();
  checkAccount(generation);
  return contacts.filter(c => !c.sessionOnly).map(c => ({ ...c })).sort((a, b) => b.updatedAt - a.updatedAt);
}

// Do not classify a bubble between its initial append and its journal commit as interrupted.
const sending = new Set<string>();
const recovered = new Set<string>();
const chatRows = (peer: string) => committed<ChatMessage[]>(K.chat(peer), []);
const chatRow = async (peer: string, id: string) => (await chatRows(peer)).find(m => m.id === id);

export async function getMessages(peer: string): Promise<ChatMessage[]> {
  const generation = accountGeneration;
  const account = await getAccount();
  if (!account) return [];
  checkAccount(generation);
  if (!recovered.has(peer)) {
    await failInterruptedSends(peer, account.userId, generation);
    checkAccount(generation);
    recovered.add(peer);
  }
  const rows = await chatRows(peer);
  checkAccount(generation);
  return [...rows];
}

const needsBundle = (row: ChatMessage) => row.prekeyDenied || row.failureReason === 'prekeyUnavailable';

async function failInterruptedSends(peer: string, self: string, generation: number) {
  const held = new Set((await textEntries(self)).map(o => o.id));
  const queuedIds = new Set((await OfflineQueue.readQueue(self)).map(i => i.id));
  const interrupted = (m: ChatMessage) =>
    m.isSent && (m.pending || m.failed) && !m.photo && !needsBundle(m) &&
    !held.has(m.id) && !queuedIds.has(m.id) && !sending.has(m.id);
  if (!(await chatRows(peer)).some(interrupted)) return;
  checkAccount(generation);
  await editMessages(peer, (messages) => {
    for (const [i, m] of messages.entries()) {
      if (interrupted(m)) messages[i] = { ...m, pending: undefined, queued: undefined, failed: undefined, textOutcome: 'delivery uncertain' };
    }
  });
}

// Serialize contact edits without waiting for the ratchet queue, and keep
// uncommitted writes invisible to concurrent readers until storage commits.
function editContact<T extends StoredContact | undefined>(
  peer: string,
  edit: (current?: Readonly<StoredContact>) => T,
): Promise<T> {
  const generation = accountGeneration;
  const run = async (): Promise<T> => {
    checkAccount(generation);
    const contacts = await Local.read<StoredContact[]>(K.contacts, []);
    checkAccount(generation);
    const index = contacts.findIndex(c => c.userId === peer);
    const updated = edit(contacts[index]);
    if (updated) {
      const next = [...contacts];
      next[index < 0 ? next.length : index] = updated;
      pendingContactsSnapshot = contacts;
      try {
        await Local.write(K.contacts, next);
      } finally {
        pendingContactsSnapshot = null;
      }
      notify();
    }
    return updated;
  };
  const nextEdit = contactEdits.then(run, run);
  contactEdits = nextEdit.catch(() => undefined);
  return nextEdit;
}

export async function markRead(peer: string) {
  await editContact(peer, c => c?.unread ? { ...c, unread: 0 } : undefined);
}

function visibleContact(peer: string, current?: StoredContact, username?: string | null, updatedAt = Date.now()): StoredContact {
  if (current && !current.sessionOnly) return current;
  return { ...current, userId: peer, sessionOnly: undefined, name: username ?? peer.slice(0, 8),
    lastMessage: '', updatedAt, unread: 0 };
}

function upsertContact(peer: string, patch: Partial<Contact>) {
  return editContact(peer, current => ({ ...visibleContact(peer, current, patch.username), ...patch }));
}

export async function startChat(username: string): Promise<Contact> {
  const generation = accountGeneration;
  const peer = await api.lookupUsername(await authToken(), username);
  checkAccount(generation);
  const contact = await upsertContact(peer.userId, { username: peer.username });
  checkAccount(generation);
  return { ...contact };
}

// A profile can be closed and reopened before its PUT/DELETE completes. Order
// same-sender reads after that edit; unrelated contacts and ratchets need not wait.
const grantWrites = new Map<string, Promise<void>>();
const autoGrantedPeers = new Set<string>();
const autoGrantPending = new Set<string>();
const grantEpoch = new Map<string, number>();

const bumpGrantEpoch = (peer: string) => grantEpoch.set(peer, (grantEpoch.get(peer) ?? 0) + 1);
function clearAutoGrant(peer: string) {
  for (const entry of autoGrantedPeers) {
    if (entry.endsWith(`\0${peer}`)) autoGrantedPeers.delete(entry);
  }
}

function autoGrantReply(peer: string, generation: number) {
  if (typeof api.getInboxProtection !== 'function' || typeof api.setDeliveryGrant !== 'function') return;
  const epoch = grantEpoch.get(peer) ?? 0;
  void (async () => {
    checkAccount(generation);
    const account = await getAccount();
    if (!account) return;
    const key = `${account.userId}\0${getApiUrl()}\0${peer}`;
    if (autoGrantedPeers.has(key) || autoGrantPending.has(key)) return;
    autoGrantPending.add(key);
    try {
      const protectedInbox = await getInboxProtection();
      checkAccount(generation);
      if (!protectedInbox || (grantEpoch.get(peer) ?? 0) !== epoch) return;
      await setDeliveryGrant(peer, true);
      checkAccount(generation);
      if ((grantEpoch.get(peer) ?? 0) === epoch) autoGrantedPeers.add(key);
    } finally {
      autoGrantPending.delete(key);
    }
  })().catch(() => undefined);
}

export async function getDeliveryGrant(senderId: string): Promise<boolean> {
  const writing = grantWrites.get(senderId);
  if (writing) await writing.catch(() => undefined);
  const allowed = await api.getDeliveryGrant(await authToken(), senderId);
  if (!allowed) clearAutoGrant(senderId);
  return allowed;
}

function orderGrantWrite(senderId: string, save: () => Promise<void>): Promise<void> {
  const generation = accountGeneration;
  const prior = grantWrites.get(senderId);
  const apply = async () => { checkAccount(generation); await save(); };
  const write = prior ? prior.then(apply, apply) : apply();
  grantWrites.set(senderId, write);
  return write.finally(() => { if (grantWrites.get(senderId) === write) grantWrites.delete(senderId); });
}

export const setDeliveryGrant = (senderId: string, allowed: boolean) => {
  if (!allowed) {
    bumpGrantEpoch(senderId);
    clearAutoGrant(senderId);
  }
  return orderGrantWrite(senderId, async () => {
    await api.setDeliveryGrant(await authToken(), senderId, allowed);
    if (!allowed) clearAutoGrant(senderId);
  });
};
export const acceptDeliveryRequest = (senderId: string, requestId: string) =>
  orderGrantWrite(senderId, async () => api.acceptDeliveryRequest(await authToken(), senderId, requestId));
export const blockDeliveryRequest = (senderId: string) => {
  bumpGrantEpoch(senderId);
  clearAutoGrant(senderId);
  const generation = accountGeneration;
  return orderGrantWrite(senderId, async () => {
    await api.blockDeliveryRequest(await authToken(), senderId);
    clearAutoGrant(senderId);
    await exclusive(async () => {
      const account = await getAccount();
      if (account) await cancelOfflineQueue(account.userId, senderId, 'blocked');
    }, generation);
  });
};
export const declineDeliveryRequest = (senderId: string) => {
  bumpGrantEpoch(senderId);
  clearAutoGrant(senderId);
  return orderGrantWrite(senderId, async () => {
    await api.declineDeliveryRequest(await authToken(), senderId);
    clearAutoGrant(senderId);
  });
};
export const unblockContact = (senderId: string) => {
  bumpGrantEpoch(senderId);
  clearAutoGrant(senderId);
  return orderGrantWrite(senderId, async () => {
    await api.unblockContact(await authToken(), senderId);
    clearAutoGrant(senderId);
  });
};
export const requestDelivery = async (recipientId: string) => api.requestDelivery(await authToken(), recipientId);
export const getDeliveryRequests = async () => {
  await Promise.allSettled([...grantWrites.values()]); // Reopening Settings during a decision must not show the old list.
  return api.getDeliveryRequests(await authToken());
};
export const getBlockedContacts = async () => {
  const generation = accountGeneration;
  await Promise.allSettled([...grantWrites.values()]); // Reopening Settings or a chat during a block/unblock must not show stale state.
  checkAccount(generation);
  return api.getBlockedContacts(await authToken());
};

let enablingProtection: Promise<void> | undefined;
export function enableInboxProtection(): Promise<void> {
  return enablingProtection ??= authToken().then(api.enableInboxProtection).finally(() => { enablingProtection = undefined; });
}
export async function getInboxProtection(): Promise<boolean> {
  if (enablingProtection) await enablingProtection.catch(() => undefined);
  return api.getInboxProtection(await authToken());
}

export async function renameContact(userId: string, name: string) {
  const alias = name.trim();
  if (!alias || alias.length > 60) throw new Error('Enter a contact name between 1 and 60 characters.');
  await editContact(userId, contact => {
    if (!contact || contact.sessionOnly) throw new Error('Contact not found.');
    return { ...contact, name: alias };
  });
}

export async function getProfile(): Promise<Profile> {
  const generation = accountGeneration;
  if (await erasurePending()) throw new Error('Erasing local account');
  const saved = await Local.read<Partial<Profile>>(K.profile, {});
  checkAccount(generation);
  return { displayName: saved.displayName ?? '', status: saved.status ?? '' };
}

export async function updateProfile(changes: Partial<Profile>): Promise<Profile> {
  const generation = accountGeneration;
  const current = await getProfile();
  checkAccount(generation);
  const displayName = (changes.displayName ?? current.displayName).trim();
  const status = (changes.status ?? current.status).trim();
  if (displayName.length > PROFILE_LIMITS.displayName) {
    throw new Error(`Enter a display name with at most ${PROFILE_LIMITS.displayName} characters.`);
  }
  if (status.length > PROFILE_LIMITS.status) {
    throw new Error(`Enter a status with at most ${PROFILE_LIMITS.status} characters.`);
  }
  const profile = { displayName, status };
  await Local.write(K.profile, profile);
  notify();
  return profile;
}

export async function registerPushToken(deviceToken: string) {
  await api.registerPushToken(await authToken(), deviceToken);
}

async function editMessages(peer: string, edit: (messages: ChatMessage[]) => void): Promise<void> {
  await updateFile<ChatMessage[]>(K.chat(peer), [], old => {
    const next = [...old];
    edit(next);
    return next;
  });
  notify();
}

async function loadSession(peer: string): Promise<string | null> {
  if (!sessionCache.has(peer)) sessionCache.set(peer, await Store.getValue(K.session(peer)));
  return sessionCache.get(peer) ?? null;
}

async function saveSession(peer: string, session: string) {
  await Store.saveValue(K.session(peer), session);
  sessionCache.set(peer, session);
}

async function deleteSession(peer: string) {
  await Store.deleteValue(K.session(peer));
  sessionCache.set(peer, null);
}

async function loadArchived(peer: string): Promise<string[]> {
  const sessions: string[] = [];
  for (let i = 0; i < ARCHIVED_SESSIONS; i++) {
    const session = await Store.getValue(K.archived(peer, i));
    if (session) sessions.push(session);
  }
  return sessions;
}

async function saveArchived(peer: string, sessions: string[]) {
  for (let i = 0; i < ARCHIVED_SESSIONS; i++) {
    const session = sessions[i];
    if (session) await Store.saveValue(K.archived(peer, i), session);
    else await Store.deleteValue(K.archived(peer, i));
  }
}

// Cancel capabilities, not history. Keep already delivered JPEGs on this device;
// no old upload, receipt, descriptor or manual retry can cross the phone change.
async function cancelPhotos(self: string, peer: string) {
  const index = await jobs(self);
  const outgoing = index.out.filter(j => j.peer === peer);
  const incoming = index.incoming.filter(j => j.peer === peer);
  if (!outgoing.length && !incoming.length && !index.pendingPosts.some(p => p.envelope.recipientUserId === peer)) return;
  for (const job of outgoing) await Local.write(uploadKey(self, job.descriptor.transfer), null);
  const stopped = new Set([...outgoing, ...incoming].map(j => j.descriptor.transfer));
  if (stopped.size) await editMessages(peer, messages => {
    for (const [i, m] of messages.entries()) {
      if (m.photo && stopped.has(m.photo.transfer) && m.photo.state !== 'delivered') {
        messages[i] = { ...m, photo: { ...m.photo, state: 'cancelled' } };
      }
    }
  });
  await editJobs(self, old => ({ out: old.out.filter(j => j.peer !== peer),
    incoming: old.incoming.filter(j => j.peer !== peer),
    pendingPosts: old.pendingPosts.filter(p => p.envelope.recipientUserId !== peer) }));
}

async function forgetPeerSessions(peer: string) {
  await Store.deleteValue(K.crossed(peer));
  await saveArchived(peer, []);
  await deleteSession(peer);
}

async function cancelOfflineQueue(self: string, peer: string, reason: 'trust' | 'blocked' = 'trust') {
  const queued = (await OfflineQueue.readQueue(self)).filter(item => item.peer === peer);
  if (!queued.length) return;
  const textIds = new Set(queued.filter(item => item.kind === 'text').map(item => item.id));
  const photoIds = new Set(queued.filter(item => item.kind === 'photo').map(item => item.id));
  await editMessages(peer, messages => {
    for (const [i, m] of messages.entries()) {
      if (textIds.has(m.id)) {
        messages[i] = {
          ...m,
          pending: undefined,
          queued: undefined,
          failed: undefined,
          retryExact: undefined,
          prekeyDenied: undefined,
          failureReason: undefined,
          ...(reason === 'blocked'
            ? { held: undefined, textOutcome: 'not sent' }
            : { textOutcome: undefined, held: true }),
        };
      } else if (photoIds.has(m.id) && m.photo && m.photo.state !== 'delivered') {
        messages[i] = { ...m, photo: { state: 'cancelled', transfer: '' } };
      }
    }
  });
  for (const id of photoIds) await writeMedia(mediaKey(self, peer, id), null);
  await OfflineQueue.removePeer(self, peer);
  notifyQueueChange();
}

// Persist the barrier first: recovery must stop queued sends even if cancellation is interrupted.
async function pauseDelivery(peer: string, rejectedFingerprint?: string, definitelyRejectedId?: string) {
  await editContact(peer, current => {
    const nextRejected = rejectedFingerprint ?? current?.rejectedFingerprint;
    const hideCurrentCode = !!nextRejected && current?.fingerprint === nextRejected;
    return {
      ...visibleContact(peer, current),
      trustRequired: true,
      trustRevision: (current?.trustRevision ?? 0) + 1,
      verifiedFingerprint: undefined,
      rejectedFingerprint: nextRejected,
      ...(hideCurrentCode ? { safetyNumber: undefined, safetyNumberQr: undefined } : {}),
    };
  });
  const self = await selfId();
  await texts.invalidate(self, peer, definitelyRejectedId);
  await cancelPhotos(self, peer);
  await cancelOfflineQueue(self, peer);
}

async function retireIdentity(peer: string, fingerprint: string | undefined, definitelyRejectedId?: string) {
  await pauseDelivery(peer, fingerprint, definitelyRejectedId);
  await forgetPeerSessions(peer);
}

async function computeSymmetricSafety(peer: string, remoteIdentityKey?: string) {
  if (!remoteIdentityKey) return undefined;
  try {
    const [localId, identity] = await Promise.all([selfId(), getIdentity()]);
    const [safetyNumber, safetyNumberQr] = await Promise.all([
      call('safetyNumber', { identity, localId, remoteId: peer, remoteIdentityKey }),
      call('safetyNumberQr', { identity, localId, remoteId: peer, remoteIdentityKey }),
    ]);
    return { safetyNumber, safetyNumberQr };
  } catch {
    return undefined;
  }
}

// Complete invalidation before publishing the new fingerprint. The inbox journal
// may replay after any write, including between the notice and contact commit.
async function recordIdentity(
  peer: string,
  fingerprint: string,
  username?: string | null,
  previous?: string,
  remoteIdentityKey?: string,
) {
  const known = (await loadContact(peer))?.fingerprint ?? previous;
  if (known && known !== fingerprint) await retireIdentity(peer, known);
  return publishIdentity(peer, known, fingerprint, username, remoteIdentityKey);
}

async function publishIdentity(
  peer: string,
  known: string | undefined,
  fingerprint: string,
  username?: string | null,
  remoteIdentityKey?: string,
) {
  if (known === fingerprint) {
    if (remoteIdentityKey) {
      const current = await loadContact(peer);
      if (current && !current.remoteIdentityKey) {
        const symmetric = await computeSymmetricSafety(peer, remoteIdentityKey);
        await upsertContact(peer, { remoteIdentityKey, ...(symmetric ?? {}) });
      }
    }
    return false;
  }
  const symmetric = await computeSymmetricSafety(peer, remoteIdentityKey);
  if (!known) {
    await upsertContact(peer, {
      fingerprint,
      ...(remoteIdentityKey && { remoteIdentityKey }),
      ...(symmetric ?? {}),
      ...(username && { username }),
    });
    return false;
  }
  const now = Date.now();
  await editMessages(peer, messages => {
    const latest = messages.findLast(m => m.kind === 'identity-changed');
    if (latest?.fingerprint !== fingerprint) {
      messages.push({
        id: newId(),
        kind: 'identity-changed',
        text: '',
        isSent: false,
        timestamp: now,
        fingerprint,
        ...(symmetric ? { safetyNumber: symmetric.safetyNumber } : {}),
      });
    }
  });
  await upsertContact(peer, {
    fingerprint,
    remoteIdentityKey,
    safetyNumber: symmetric?.safetyNumber,
    safetyNumberQr: symmetric?.safetyNumberQr,
    identityChangedAt: now,
    rejectedFingerprint: undefined,
  });
  return true;
}

async function lookupPeerIdentity(peer: string) {
  const { identityKey } = await api.fetchBundle(await authToken(), peer, DEVICE_ID);
  return call('bundlePeer', { identityKey });
}

// This lookup is optional: the persistent hold stays visible and comparison
// fetches the code again if offline. Failures saving the new pin must propagate.
async function refreshRetiredIdentity(peer: string, known: string | undefined) {
  const peerId = await lookupPeerIdentity(peer).catch(() => undefined);
  if (peerId) await publishIdentity(peer, known, peerId.fingerprint, undefined, peerId.remoteIdentityKey);
}

async function rejectIdentity(peer: string, definitelyRejectedId?: string) {
  const known = (await loadContact(peer))?.fingerprint;
  await retireIdentity(peer, known, definitelyRejectedId);
  await refreshRetiredIdentity(peer, known);
}

export type IdentityComparison = {
  peer: string;
  fingerprint: string;
  safetyNumber: string;
  qrPayload: string;
  revision: number;
  heldIds: string[];
};

async function sessionRemoteKey(peer: string, expectedFingerprint: string): Promise<string | undefined> {
  const session = await loadSession(peer);
  if (!session) return undefined;
  const sp = await call('sessionPeer', { session });
  return sp.fingerprint === expectedFingerprint && sp.remoteIdentityKey ? sp.remoteIdentityKey : undefined;
}

async function resolvePeerIdentity(peer: string, contact: StoredContact) {
  if (!contact.fingerprint || contact.rejectedFingerprint) {
    return lookupPeerIdentity(peer);
  }
  if (contact.remoteIdentityKey) {
    return { fingerprint: contact.fingerprint, remoteIdentityKey: contact.remoteIdentityKey };
  }
  const fromSession = await sessionRemoteKey(peer, contact.fingerprint);
  if (fromSession) {
    return { fingerprint: contact.fingerprint, remoteIdentityKey: fromSession };
  }
  return lookupPeerIdentity(peer);
}

/** Never infer trust from a lookup, a displayed code, or the receipt of an INITIAL. */
export function compareIdentity(peer: string): Promise<IdentityComparison> {
  return exclusive(async () => {
    const contact = await loadContact(peer);
    if (!contact) throw new Error('Contact not found.');
    const { fingerprint, remoteIdentityKey } = await resolvePeerIdentity(peer, contact);
    if (fingerprint === contact.rejectedFingerprint) throw new Error('Replacement security code unavailable.');
    if (fingerprint !== contact.fingerprint) {
      await recordIdentity(peer, fingerprint, undefined, undefined, remoteIdentityKey);
    }
    const [localId, identity] = await Promise.all([selfId(), getIdentity()]);
    const [safetyNumber, qrPayload] = await Promise.all([
      call('safetyNumber', { identity, localId, remoteId: peer, remoteIdentityKey }),
      call('safetyNumberQr', { identity, localId, remoteId: peer, remoteIdentityKey }),
    ]);
    const latest = await loadContact(peer);
    if (
      latest &&
      (latest.remoteIdentityKey !== remoteIdentityKey ||
        latest.safetyNumber !== safetyNumber ||
        latest.safetyNumberQr !== qrPayload)
    ) {
      await upsertContact(peer, { remoteIdentityKey, safetyNumber, safetyNumberQr: qrPayload });
    }
    const current = await loadContact(peer);
    return {
      peer,
      fingerprint,
      safetyNumber,
      qrPayload,
      revision: current?.trustRevision ?? 0,
      heldIds: (await getMessages(peer)).filter(m => m.held).map(m => m.id),
    };
  });
}

async function checkComparison({ peer, fingerprint, safetyNumber, qrPayload, revision }: IdentityComparison) {
  const contact = await loadContact(peer);
  if (
    !fingerprint ||
    !safetyNumber ||
    !qrPayload ||
    fingerprint !== contact?.fingerprint ||
    fingerprint === contact.rejectedFingerprint ||
    revision !== (contact.trustRevision ?? 0)
  ) {
    throw new Error('The security code changed. Compare again.');
  }
  const remoteIdentityKey = contact.remoteIdentityKey ?? await sessionRemoteKey(peer, fingerprint);
  if (!remoteIdentityKey) {
    throw new Error('The security code changed. Compare again.');
  }
  const [localId, identity] = await Promise.all([selfId(), getIdentity()]);
  const [currentSafetyNumber, currentQrPayload] = await Promise.all([
    call('safetyNumber', { identity, localId, remoteId: peer, remoteIdentityKey }),
    call('safetyNumberQr', { identity, localId, remoteId: peer, remoteIdentityKey }),
  ]);
  if (safetyNumber !== currentSafetyNumber || qrPayload !== currentQrPayload) {
    throw new Error('The security code changed. Compare again.');
  }
  return { localId, identity, remoteIdentityKey };
}

/** Verifies a scanned bidirectional safety number QR payload against the currently reviewed snapshot. */
export function verifySafetyNumberQr(
  peer: string,
  scannedQr: string,
  review: IdentityComparison,
): Promise<SafetyNumberQrResult> {
  return exclusive(async () => {
    if (review.peer !== peer) {
      throw new Error('The security code changed. Compare again.');
    }
    const { localId, identity, remoteIdentityKey } = await checkComparison(review);
    return call('verifySafetyNumberQr', {
      scanned: scannedQr,
      identity,
      localId,
      remoteId: peer,
      remoteIdentityKey,
    });
  });
}

export function confirmIdentity(review: IdentityComparison) {
  return exclusive(async () => {
    const { peer, fingerprint, heldIds } = review;
    await checkComparison(review);
    const held = (await getMessages(peer)).filter(m => m.held);
    if (held.length !== heldIds.length || held.some((m, i) => m.id !== heldIds[i])) {
      throw new Error('The code or held messages changed. Compare again.');
    }
    // Keep the durable barrier until the entire reviewed batch finishes. Only these
    // ids may pass it, and only for the key the sender just compared.
    for (const message of held) {
      // Claim before attempting delivery. Polls never recreate a draft from plaintext after this claim.
      await showText(peer, message.id, { pending: true });
      await stageText(peer, message, fingerprint);
      if ((await chatRow(peer, message.id))?.held) return;
    }
    await upsertContact(peer, { verifiedFingerprint: fingerprint, trustRequired: false, rejectedFingerprint: undefined });
  });
}

/** Clears the local verified mark without setting a mismatch send-block. Nothing here touches the network. */
export function clearIdentityVerification(review: IdentityComparison) {
  return exclusive(async () => {
    const { peer } = review;
    await checkComparison(review);
    await editContact(peer, current => current && ({
      ...current,
      verifiedFingerprint: undefined,
      trustRevision: (current.trustRevision ?? 0) + 1,
    }));
  });
}

/** Cancel the reviewed sends, not the identity barrier. Nothing here touches the network. */
export function cancelIdentity(review: IdentityComparison) {
  return exclusive(async () => {
    const { peer, heldIds } = review;
    await checkComparison(review);
    await pauseDelivery(peer);
    await markCancelled(peer, heldIds);
  });
}

function markCancelled(peer: string, heldIds: string[]) {
  const ids = new Set(heldIds);
  return editMessages(peer, messages => {
    for (const [i, m] of messages.entries()) {
      if (m.held && ids.has(m.id)) messages[i] = { ...m, held: undefined, cancelled: true };
    }
  });
}

export function cancelHeldTexts(peer: string, heldIds: string[]) {
  return exclusive(() => markCancelled(peer, heldIds));
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

function sanitizeReply(
  replyTo: Reply.ReplyRef,
  ownUsername?: string | null,
  peerUsername?: string | null,
): Reply.ReplyRef {
  if (!replyTo.owner) return replyTo;
  return {
    ...replyTo,
    author: Reply.formatReplyFallbackAuthor(replyTo.owner === 'self' ? ownUsername : peerUsername),
  };
}

export type SendOptions = { queueOffline?: boolean };

// Shows the message immediately, then encrypts and sends it in the background.
// The first message to a peer runs the PQXDH handshake against its prekey bundle.
export async function sendText(
  peer: string,
  text: string,
  replyTo?: Reply.ReplyRef,
  options?: SendOptions,
): Promise<void> {
  const generation = accountGeneration;
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  checkAccount(generation);
  const contact = replyTo?.owner ? await loadContact(peer) : undefined;
  checkAccount(generation);
  const safeReply = replyTo ? sanitizeReply(replyTo, account.username, contact?.username) : undefined;
  const queueOffline = options?.queueOffline === true;
  const entry: ChatMessage = {
    id: Protocol.newPhotoId(),
    text,
    replyTo: safeReply,
    isSent: true,
    timestamp: Date.now(),
    pending: true,
    ...(queueOffline ? { queued: true } : {}),
  };
  sending.add(entry.id);
  try {
    // A durable visible bubble precedes the journal. A crash in that gap never
    // authorizes reconstruction of a possibly sent envelope from its plaintext.
    await editMessages(peer, messages => { messages.push(entry); });
    checkAccount(generation);
    await upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });
    await exclusive(async () => {
      // A local delete may have won the queue while the preview was being saved.
      if (!(await chatRow(peer, entry.id))) return;
      if (queueOffline) {
        const currentContact = await loadContact(peer);
        if (currentContact?.trustRequired) {
          await showText(peer, entry.id, { held: true });
          return;
        }
        const sender = identityTag(await getIdentity());
        try {
          await OfflineQueue.enqueueItem(account.userId, {
            kind: 'text',
            id: entry.id,
            peer,
            text,
            ...(safeReply ? { replyTo: safeReply } : {}),
            queuedAt: entry.timestamp,
            relay: getApiUrl(),
            sender,
            ...(currentContact?.fingerprint ? { expectedFingerprint: currentContact.fingerprint } : {}),
          });
        } catch (error) {
          await showText(peer, entry.id, { textOutcome: 'not sent' });
          throw error;
        }
        notifyQueueChange();
        return;
      }
      await stageText(peer, entry);
    }, generation);
  } finally {
    sending.delete(entry.id);
  }
}

/** Only a failed bundle lookup permits fresh allocation. All other retries require the exact journal entry. */
export async function retryMessage(peer: string, id: string): Promise<void> {
  const generation = accountGeneration;
  const message = await chatRow(peer, id);
  checkAccount(generation);
  if (message?.photo) return retryPhoto(peer, id);
  if (message?.isSent) await exclusive(async () => {
    const row = await chatRow(peer, id);
    if (!row || row.held || row.cancelled || row.queued) return;
    if (needsBundle(row)) {
      await showText(peer, id, { pending: true }); // claim before allocating any bytes
      return stageText(peer, row);
    }
    await texts.retry(await selfId(), peer, id);
  }, generation);
}

function showText(peer: string, id: string, status: Partial<ChatMessage>) {
  return editMessages(peer, messages => {
    const i = messages.findIndex(m => m.id === id);
    if (i >= 0) messages[i] = { ...messages[i], pending: undefined, queued: undefined, failed: undefined, held: undefined,
      retryExact: undefined, prekeyDenied: undefined, failureReason: undefined, textOutcome: undefined, ...status };
  });
}

const texts = textOutbox({
  token: authToken,
  sender: async () => identityTag(await getIdentity()),
  contact: loadContact,
  session: loadSession,
  sessionKey: async peer => {
    const session = await loadSession(peer);
    return session ? (await call('sessionPeer', { session })).remoteIdentityKey : null;
  },
  install: saveSession,
  changed: rejectIdentity,
  show: async (peer, id, outcome, wireId) => {
    if (outcome === 'held') return showText(peer, id, { held: true });
    if (outcome === 'retryable') return showText(peer, id, { failed: true });
    if (outcome === 'sent') {
      await showText(peer, id, wireId ? { wireId } : {});
      autoGrantReply(peer, accountGeneration);
      return;
    }
    if (outcome === 'not sent' || outcome === 'delivery uncertain') return showText(peer, id, { textOutcome: outcome });

    // Recovery revisits these manual retries on every poll. Don't rewrite an unchanged chat.
    const row = await chatRow(peer, id);
    if (outcome === 'manual uncertain') {
      if (!row?.retryExact) await showText(peer, id, { textOutcome: 'delivery uncertain', retryExact: true });
    } else {
      const failureReason = outcome === 'denied' ? 'deliveryDenied' : 'inboxFull';
      if (!row?.failed || row.failureReason !== failureReason) await showText(peer, id, { failed: true, failureReason });
    }
  },
});

async function discardTexts(self: string, peer: string, id?: string) {
  await texts.discard(self, peer, id);
  const legacy = await Local.read<HeldText[]>(K.outbox, []);
  const kept = legacy.filter(o => o.peer !== peer || (id !== undefined && o.id !== id));
  if (kept.length !== legacy.length) await Local.write(K.outbox, kept);
}

async function wipeChatData(peer: string): Promise<void> {
  const self = await selfId();
  await discardTexts(self, peer);
  const removedQueued = await OfflineQueue.removePeer(self, peer);
  for (const item of removedQueued) {
    if (item.kind === 'photo') await writeMedia(mediaKey(self, peer, item.id), null);
  }
  if (removedQueued.length) notifyQueueChange();
  const existing = await chatRows(peer);
  for (const m of existing) {
    if (m.photo) await writeMedia(mediaKey(self, peer, m.id), null);
  }
  await cancelPhotos(self, peer);
  await editMessages(peer, (messages) => {
    messages.length = 0;
  });
}

/** Removes a single message (and its local media / pending jobs) and updates the contact preview. */
export function deleteMessage(peer: string, id: string): Promise<void> {
  return exclusive(async () => {
    const target = await chatRow(peer, id);
    if (!target) return;
    const self = await selfId();
    if (target.photo) {
      await writeMedia(mediaKey(self, peer, id), null);
      const index = await jobs(self);
      const droppedOut = index.out.filter((j) => j.peer === peer && j.descriptor.id === id);
      for (const job of droppedOut) await Local.write(uploadKey(self, job.descriptor.transfer), null);
      const droppedTransfers = new Set(
        droppedOut.flatMap((j) => [j.descriptor.transfer, ...j.previous.map((p) => p.transfer)]),
      );
      await editJobs(self, (old) => ({
        out: old.out.filter((j) => j.peer !== peer || j.descriptor.id !== id),
        incoming: old.incoming.filter((j) => j.peer !== peer || j.localId !== id),
        pendingPosts: old.pendingPosts.filter((p) => !droppedTransfers.has(p.transfer)),
      }));
    }
    if (target.isSent && !target.photo) await discardTexts(self, peer, id);
    if (target.isSent && await OfflineQueue.removeItem(self, peer, id)) notifyQueueChange();
    await editMessages(peer, (messages) => {
      const index = messages.findIndex((m) => m.id === id);
      if (index >= 0) messages.splice(index, 1);
    });
    const latest = (await chatRows(peer)).findLast(m => m.kind !== 'identity-changed');
    await editContact(peer, c => c && { ...c, lastMessage: latest?.photo ? photoPreview(latest.caption) : latest?.text ?? '',
      updatedAt: latest?.timestamp ?? c.updatedAt });
  });
}

/** Clears all messages and local media for a chat while keeping the contact and Signal session. */
export function clearChat(peer: string): Promise<void> {
  return exclusive(async () => {
    await wipeChatData(peer);
    await editContact(peer, c => c && { ...c, lastMessage: '', unread: 0 });
  });
}

/** Deletes a chat, its messages, local media, and contact entry while preserving Signal sessions. */
export function deleteChat(peer: string): Promise<void> {
  return exclusive(async () => {
    await wipeChatData(peer);
    // Keep only what the retained ratchet and eventual account erasure need.
    await editContact(peer, current => {
      if (!current) return;
      const { fingerprint, remoteIdentityKey, rejectedFingerprint, trustRequired, trustRevision } = current;
      return { userId: peer, sessionOnly: true, name: '', lastMessage: '', updatedAt: 0, unread: 0,
        fingerprint, remoteIdentityKey, rejectedFingerprint, trustRequired, trustRevision: (trustRevision ?? 0) + 1 };
    });
  });
}

async function stageText(peer: string, entry: ChatMessage, matchedFingerprint?: string, onStaged?: () => void) {
  const self = await selfId();
  const contact = await loadContact(peer);
  const hold = () => showText(peer, entry.id, { held: true });
  if (contact?.trustRequired && (!matchedFingerprint || matchedFingerprint !== contact.fingerprint)) return hold();
  const relay = getApiUrl();
  const sender = identityTag(await getIdentity());
  const existing = await loadSession(peer);
  let replyForWire = entry.replyTo;
  if (replyForWire) {
    const resolvedId = replyForWire.id
      ? ((await chatRows(peer)).find((m) => m.id === replyForWire!.id)?.wireId ?? replyForWire.id)
      : undefined;
    const account = await getAccount();
    replyForWire = sanitizeReply(
      resolvedId ? { ...replyForWire, id: resolvedId } : replyForWire,
      account?.username,
      contact?.username,
    );
    if (replyForWire.id !== entry.replyTo?.id || replyForWire.author !== entry.replyTo?.author) {
      const updatedReply = replyForWire;
      await editMessages(peer, (messages) => {
        const i = messages.findIndex((m) => m.id === entry.id);
        if (i >= 0) messages[i] = { ...messages[i], replyTo: updatedReply };
      });
    }
  }
  const wire = replyForWire ? Reply.encodeReply(entry.text, replyForWire) : Reply.escapeReplyText(entry.text);
  const text = Protocol.escapePhotoText(wire);
  let out;
  try {
    out = existing ? await call('encrypt', { session: existing, text }) : await call('initiate', {
      identity: await getIdentity(), bundle: await api.fetchBundle(await authToken(), peer, DEVICE_ID), text,
    });
    if (existing && contact?.fingerprint && contact.fingerprint !== out.fingerprint) {
      await retireIdentity(peer, out.fingerprint);
      await hold();
      return refreshRetiredIdentity(peer, contact.fingerprint);
    }
    if (await recordIdentity(peer, out.fingerprint, undefined, undefined, out.remoteIdentityKey)) return hold();
  } catch (error) {
    if (!existing && error instanceof api.ApiError && error.status === 403 && error.code !== 'ACCOUNT_INACTIVE') {
      await showText(peer, entry.id, { prekeyDenied: true, failed: true, failureReason: 'deliveryDenied' });
      throw new DeliveryDeniedError();
    }
    if (!existing && error instanceof api.ApiError && ([0, 408, 423, 429].includes(error.status) || error.status >= 500)) {
      await showText(peer, entry.id, { failed: true, failureReason: 'prekeyUnavailable' });
      throw error;
    }
    await showText(peer, entry.id, { textOutcome: 'not sent' });
    throw error;
  }
  // Approval may take days. The replay deadline belongs to the allocated envelope, not the bubble.
  const metadata = { id: entry.id, createdAt: Date.now(), operationId: matchedFingerprint ? Protocol.newPhotoId() : undefined };
  onStaged?.();
  await texts.stage(self, metadata, { relay, sender, fingerprint: out.fingerprint,
    envelope: { recipientUserId: peer, recipientDeviceId: DEVICE_ID, type: out.type,
      content: out.content, recipientIdentityKey: out.remoteIdentityKey } }, out.session, !!matchedFingerprint);
}

const isTransientQueueError = (error: unknown) =>
  error instanceof api.ApiError &&
  error.code !== 'INBOX_FULL' &&
  ([0, 408, 423].includes(error.status) || error.status >= 500);

async function flushPendingOutbox() {
  // Pre-journal transfer holds have neither an identity pin nor exact bytes.
  // Retire them as uncertain instead of encrypting against today's bundle.
  const legacy = await Local.read<HeldText[]>(K.outbox, []);
  for (const { peer, id } of legacy) await showText(peer, id, { textOutcome: 'delivery uncertain' });
  if (legacy.length) await Local.write(K.outbox, []);
  const self = await selfId();
  await texts.flush(self);
}

async function flushOfflineQueue(self: string) {
  const queued = await OfflineQueue.readQueue(self);
  if (!queued.length) return;

  const blockedPeers = new Set<string>();
  for (const entry of await textEntries(self)) {
    if (entry.state.phase !== 'finished') blockedPeers.add(entry.envelope.recipientUserId);
  }
  const activePhotoPhases = new Set<Outgoing['phase']>(['upload', 'encrypt', 'commit', 'post']);
  for (const job of (await jobs(self)).out) {
    if (activePhotoPhases.has(job.phase) && !job.permissionDenied) blockedPeers.add(job.peer);
  }

  const currentRelay = getApiUrl();
  const currentSender = identityTag(await getIdentity());

  for (const item of queued) {
    if (item.relay !== currentRelay || item.sender !== currentSender) {
      if (item.kind === 'text') {
        await showText(item.peer, item.id, { textOutcome: 'not sent' });
      } else {
        await photoView(item.peer, item.id, { state: 'cancelled', transfer: '' });
        await writeMedia(mediaKey(self, item.peer, item.id), null);
      }
      if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
      continue;
    }

    const row = await chatRow(item.peer, item.id);
    if (!row) {
      if (item.kind === 'photo') await writeMedia(mediaKey(self, item.peer, item.id), null);
      if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
      continue;
    }

    if (item.kind === 'text') {
      const alreadyStaged = (await textEntries(self)).some(e => e.id === item.id);
      if (alreadyStaged || row.wireId !== undefined || (!row.queued && !row.pending)) {
        if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
        if (alreadyStaged) blockedPeers.add(item.peer);
        continue;
      }
    } else {
      const alreadyJob = (await jobs(self)).out.some(j => j.peer === item.peer && j.descriptor.id === item.id);
      if (alreadyJob || row.photo?.state !== 'queuedOffline') {
        if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
        if (alreadyJob) blockedPeers.add(item.peer);
        continue;
      }
    }

    const contact = await loadContact(item.peer);
    const fingerprintMismatch = !!item.expectedFingerprint && (
      contact?.fingerprint !== item.expectedFingerprint ||
      contact?.rejectedFingerprint === item.expectedFingerprint
    );
    if (contact?.trustRequired || fingerprintMismatch) {
      if (item.kind === 'text') {
        await showText(item.peer, item.id, { held: true });
      } else {
        await photoView(item.peer, item.id, { state: 'cancelled', transfer: '' });
        await writeMedia(mediaKey(self, item.peer, item.id), null);
      }
      if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
      blockedPeers.add(item.peer);
      continue;
    }

    if (blockedPeers.has(item.peer)) continue;

    if (item.kind === 'text') {
      await showText(item.peer, item.id, { pending: true });
      let enteredStage = false;
      try {
        await stageText(item.peer, row, undefined, () => { enteredStage = true; });
        if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
        const peerHasUnfinished = (await textEntries(self)).some(
          e => e.envelope.recipientUserId === item.peer && e.state.phase !== 'finished',
        );
        if (peerHasUnfinished || (await loadContact(item.peer))?.trustRequired) {
          blockedPeers.add(item.peer);
        }
      } catch (error) {
        const stagedInOutbox = enteredStage || (await textEntries(self)).some(e => e.id === item.id);
        if (stagedInOutbox) {
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
          if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
        } else if (api.hasCode(error, 'ACCOUNT_INACTIVE')) {
          await showText(item.peer, item.id, { pending: true, queued: true });
          throw error;
        } else if (isTransientQueueError(error)) {
          await showText(item.peer, item.id, { pending: true, queued: true });
          blockedPeers.add(item.peer);
        } else {
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
        }
      }
    } else {
      const jpeg = await getPhotoData(item.peer, item.id);
      if (!jpeg) {
        await photoView(item.peer, item.id, { state: 'failed', transfer: '' });
        if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
        continue;
      }
      try {
        await stagePhoto(self, item.peer, item.id, jpeg, undefined, item.caption);
        if (item.caption) {
          const preview = photoPreview(item.caption);
          const latest = (await chatRows(item.peer)).findLast(m => m.kind !== 'identity-changed');
          if (latest?.id === item.id) {
            await editContact(item.peer, c => (c && c.lastMessage !== preview ? { ...c, lastMessage: preview } : undefined));
          }
        }
        if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
      } catch (error) {
        const hasJob = (await jobs(self)).out.some(j => j.peer === item.peer && j.descriptor.id === item.id);
        if (hasJob) {
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
          if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
        } else if (api.hasCode(error, 'ACCOUNT_INACTIVE')) {
          await photoView(item.peer, item.id, { state: 'queuedOffline', transfer: '' });
          throw error;
        } else if ((await loadContact(item.peer))?.trustRequired) {
          await photoView(item.peer, item.id, { state: 'cancelled', transfer: '' });
          await writeMedia(mediaKey(self, item.peer, item.id), null);
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
        } else if (isTransientQueueError(error)) {
          blockedPeers.add(item.peer);
        } else if (error instanceof DeliveryDeniedError) {
          await photoView(item.peer, item.id, { state: 'permissionRequired', transfer: '' });
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
        } else {
          await photoView(item.peer, item.id, { state: 'failed', transfer: '' });
          if (await OfflineQueue.removeItem(self, item.peer, item.id)) notifyQueueChange();
          blockedPeers.add(item.peer);
        }
      }
    }
  }
}

async function selfId(): Promise<string> {
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  return account.userId;
}

export async function getPhotoData(peer: string, id: string): Promise<string | null> {
  const file = await readMedia(mediaKey(await selfId(), peer, id));
  return typeof file === 'string' ? file : file?.jpeg ?? null;
}

async function photoView(peer: string, id: string, photo: PhotoView) {
  await editMessages(peer, (messages) => {
    const i = messages.findIndex((m) => m.id === id);
    if (i >= 0) messages[i] = { ...messages[i], photo };
  });
}

const nextCheck = new Map<string, number>();
const defer = (transfer: string, ms = 30_000) => nextCheck.set(transfer, Date.now() + ms);
const due = (transfer: string) => (nextCheck.get(transfer) ?? 0) <= Date.now();
export function resetRetryBackoff(): void {
  nextCheck.clear();
}

// Commit only outstanding write-ahead records, *before* any operation can use
// a ratchet. A POST retry never writes the saved session a second time.
async function commitOut(self: string, job: Outgoing): Promise<Outgoing> {
  if (job.phase !== 'commit' || !job.session) return job;
  await saveSession(job.peer, job.session);
  const next = { ...job, phase: 'post' as const, session: undefined };
  await putOut(self, next);
  return next;
}
async function recoverCommits(self: string) {
  await texts.recover(self);
  await recoverInbox(self);
  let index = await jobs(self);
  // The hold is durable before cancellation. Finish interrupted cancellation
  // before *any* queued action (including manual retry or trust confirmation).
  if (index.out.length || index.pendingPosts.length) {
    const peers = new Set([...index.out.map(j => j.peer), ...index.pendingPosts.map(p => p.envelope.recipientUserId)]);
    for (const contact of await loadContacts()) {
      if (contact.trustRequired && peers.has(contact.userId)) await cancelPhotos(self, contact.userId);
    }
    index = await jobs(self);
  }
  const queuedOffline = await OfflineQueue.readQueue(self);
  if (queuedOffline.length) {
    const queuedPeers = new Set(queuedOffline.map(item => item.peer));
    for (const contact of await loadContacts()) {
      if (contact.trustRequired && queuedPeers.has(contact.userId)) await cancelOfflineQueue(self, contact.userId);
    }
  }
  // Pre-identity versions persisted unbound work. Never fill in a missing pin
  // from today's session. In particular, don't install an unbound commit.
  for (const job of index.out) {
    if (!(await jobs(self)).out.includes(job)) continue;
    const envelopePhase = job.phase === 'commit' || job.phase === 'post';
    if (!job.recipientIdentityKey || (envelopePhase && job.envelope?.recipientIdentityKey !== job.recipientIdentityKey)) {
      await cancelPhotos(self, job.peer);
    } else if (job.phase === 'commit') {
      const current = await loadSession(job.peer);
      if (!job.session || (await call('sessionPeer', { session: job.session })).remoteIdentityKey !== job.recipientIdentityKey ||
          (current && (await call('sessionPeer', { session: current })).remoteIdentityKey !== job.recipientIdentityKey)) {
        await cancelPhotos(self, job.peer);
      } else await commitOut(self, job);
    }
  }
  if (index.pendingPosts.some(p => !p.envelope.recipientIdentityKey)) {
    await editJobs(self, old => ({ ...old, pendingPosts: old.pendingPosts.filter(p => p.envelope.recipientIdentityKey) }));
  }
}

async function finishOutgoing(self: string, job: Outgoing, state: 'delivered' | 'expired') {
  const { peer, descriptor: { id, transfer, expiresAt } } = job;
  await photoView(peer, id, { state, transfer, expiresAt });
  if (state === 'delivered') {
    await editJobs(self, old => ({ ...old, out: old.out.filter(j => j.peer !== peer || j.descriptor.id !== id) }));
  } else if (job.phase !== 'expired') await putOut(self, { ...job, phase: 'expired' });
  if (state === 'expired') defer(transfer, 6 * 60 * 60_000); // Rare late-ACK reconciliation, not every inbox poll.
  else nextCheck.delete(transfer);
}

// Resolve the session (or first-contact bundle) once per attempt, before the
// blob PUT. Use exactly that context to encrypt the descriptor after upload.
async function photoRecipient(token: string, peer: string) {
  const session = await loadSession(peer);
  if (session) {
    const identity = await call('sessionPeer', { session });
    const known = (await loadContact(peer))?.fingerprint;
    if (!known || identity.fingerprint === known) return { session, ...identity };
    await forgetPeerSessions(peer); // never let a stale cached session change the contact pin
  }
  const bundle = await api.fetchBundle(token, peer, DEVICE_ID);
  return { bundle, ...await call('bundlePeer', { identityKey: bundle.identityKey }) };
}

type PhotoRecipient = Awaited<ReturnType<typeof photoRecipient>>;

async function advanceOutgoing(self: string, token: string, job: Outgoing, recipient?: PhotoRecipient, resume = false) {
  const { peer, descriptor: { id, transfer } } = job;
  // Even a rejected replacement upload can have a delivered predecessor.
  // If this supersedes an uncertain POST, its already-allocated envelope still
  // has to be retried; receipt reconciliation must not throw that away.
  for (const attempt of job.previous) {
    const receiptCheck = `receipt_${attempt.transfer}`;
    if (!due(receiptCheck)) continue;
    const status = await Photos.photoStatus(token, attempt.transfer).catch(() => null);
    defer(receiptCheck, 60_000);
    if (status?.state === 'DELIVERED' && status.receipt === attempt.proof) {
      // Its receipt proves this exact transfer needs no more descriptor replays.
      await editJobs(self, old => ({ ...old, pendingPosts: old.pendingPosts.filter(p => p.transfer !== attempt.transfer) }));
      if (job.phase === 'post' && !job.permissionDenied && job.envelope) {
        const envelope = job.envelope;
        await editJobs(self, old => ({ ...old, pendingPosts: [...old.pendingPosts.filter(p => p.transfer !== transfer), { transfer, envelope }] }));
      }
      return finishOutgoing(self, job, 'delivered');
    }
  }
  if (job.permissionDenied && !resume) {
    // A prior POST can have succeeded before a later retry was denied. Only
    // reconcile receipts here; a cold launch or poll must never resume delivery.
    defer(transfer, 6 * 60 * 60_000);
    if (job.phase === 'post') {
      const status = await Photos.photoStatus(token, transfer).catch(() => null);
      if (status?.state === 'DELIVERED' && status.receipt === job.descriptor.proof) {
        await finishOutgoing(self, job, 'delivered');
      }
    }
    return;
  }
  if (job.permissionDenied) job = { ...job, permissionDenied: undefined };
  if (job.phase === 'idle') { defer(transfer, 6 * 60 * 60_000); return; }
  if (job.phase === 'upload' || job.phase === 'encrypt') {
    recipient ??= await photoRecipient(token, peer);
    if (recipient.remoteIdentityKey !== job.recipientIdentityKey) {
      await cancelPhotos(self, peer);
      await recordIdentity(peer, recipient.fingerprint, undefined, undefined, recipient.remoteIdentityKey);
      throw new Error('Photo recipient changed');
    }
  }
  if (job.phase === 'upload') {
    const data = await Local.read<string | null>(uploadKey(self, transfer), null);
    if (!data) throw new Error('Encrypted upload unavailable');
    const status = await Photos.uploadPhoto(token, peer, transfer, unpack(data), job.receiptHash, job.recipientIdentityKey);
    job = { ...job, descriptor: { ...job.descriptor, expiresAt: status.expiresAt }, phase: 'encrypt' };
    if (status.state === 'EXPIRED') {
      await finishOutgoing(self, job, 'expired');
      await Local.write(uploadKey(self, transfer), null);
      return;
    }
    await putOut(self, job);
    await Local.write(uploadKey(self, transfer), null);
  }
  if (job.phase === 'encrypt') {
    if (!recipient) throw new Error('Missing photo recipient');
    const text = Protocol.encodePhoto(job.descriptor);
    const out = 'bundle' in recipient
      ? await call('initiate', { identity: await getIdentity(), bundle: recipient.bundle, text })
      : await call('encrypt', { session: recipient.session, text });
    if (out.remoteIdentityKey !== job.recipientIdentityKey) throw new Error('Photo recipient changed');
    job = { ...job, phase: 'commit', session: out.session, envelope: {
      recipientUserId: peer, recipientDeviceId: DEVICE_ID, type: out.type, content: out.content, recipientIdentityKey: out.remoteIdentityKey,
    } };
    await putOut(self, job);
  }
  if (job.phase === 'commit') job = await commitOut(self, job);
  if (job.phase === 'post') {
    await api.sendEnvelope(token, job.envelope!, { photoTransferId: transfer });
    await photoView(peer, id, { state: 'queued', transfer, expiresAt: job.descriptor.expiresAt });
    await putOut(self, { ...job, phase: 'status', envelope: undefined });
    defer(transfer);
    autoGrantReply(peer, accountGeneration);
    return;
  }
  if (job.phase === 'status' || job.phase === 'expired') {
    let status: Awaited<ReturnType<typeof Photos.photoStatus>>;
    try { status = await Photos.photoStatus(token, transfer); }
    catch (error) {
      if (Date.now() >= job.descriptor.expiresAt) return finishOutgoing(self, job, 'expired');
      throw error;
    }
    if (status.state === 'DELIVERED' && status.receipt === job.descriptor.proof) return finishOutgoing(self, job, 'delivered');
    if (status.state === 'EXPIRED') return finishOutgoing(self, job, 'expired');
    defer(transfer);
  }
}

async function driveOutgoing(self: string, token: string, job: Outgoing, recipient?: PhotoRecipient, resume = false) {
  try { await advanceOutgoing(self, token, job, recipient, resume); }
  catch (error) {
    if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
    if (api.hasCode(error, api.IDENTITY_CHANGED)) {
      await rejectIdentity(job.peer);
      throw new Error('Photo recipient changed');
    }
    defer(job.descriptor.transfer, 10_000);
    const current = (await jobs(self)).out.find(j => j.descriptor.transfer === job.descriptor.transfer);
    if (current && current.phase !== 'status' && current.phase !== 'expired') {
      const { id, transfer, expiresAt } = current.descriptor;
      if (error instanceof api.ApiError && error.status === 403 &&
          (current.phase === 'upload' || current.phase === 'encrypt' || current.phase === 'post')) {
        // A denied POST may follow an earlier lost response. Keep the exact
        // envelope and advanced session; neither reset nor encrypt again here.
        await putOut(self, { ...current, permissionDenied: true });
        await photoView(job.peer, id, { state: 'permissionRequired', transfer, expiresAt: expiresAt || undefined });
        throw new DeliveryDeniedError();
      }
      await photoView(job.peer, id, { state: 'failed', transfer, expiresAt: expiresAt || undefined });
      const code = (error as { status?: number })?.status ?? 0;
      if (current.phase === 'upload' && [400, 404, 409, 413, 415, 422].includes(code)) {
        await putOut(self, { ...current, phase: 'idle' });
        await Local.write(uploadKey(self, transfer), null);
      }
    }
    throw new Error('Could not send photo.');
  }
}

const photoPreview = (caption?: string) => (caption ? `Photo: ${caption}` : 'Photo');

async function stagePhoto(self: string, peer: string, id: string, jpeg: string, previous?: Outgoing, caption?: string) {
  const token = await authToken();
  const identity = await photoRecipient(token, peer).catch(error => {
    if (error instanceof api.ApiError && error.status === 403 && error.code !== 'ACCOUNT_INACTIVE') throw new DeliveryDeniedError();
    throw error;
  });
  const changed = await recordIdentity(peer, identity.fingerprint, undefined, undefined, identity.remoteIdentityKey);
  if (changed || (await loadContact(peer))?.trustRequired ||
      (previous && previous.recipientIdentityKey !== identity.remoteIdentityKey)) {
    throw new Error('Recipient changed. Choose the photo again.');
  }
  const transfer = Protocol.newPhotoId();
  const sealed = await Protocol.sealPhoto(jpeg, id, transfer, self, peer);
  const existing = previous ? undefined : await chatRow(peer, id);
  const timestamp = previous?.timestamp ?? existing?.timestamp ?? Date.now();
  const resolvedCaption = caption !== undefined ? caption : (previous?.descriptor.caption ?? existing?.caption);
  const job: Outgoing = { peer, recipientIdentityKey: identity.remoteIdentityKey, timestamp, receiptHash: sealed.receiptHash, phase: 'upload',
    descriptor: { v: 1, kind: 'photo', id, transfer, key: sealed.key, proof: sealed.proof, expiresAt: 0, ...(resolvedCaption ? { caption: resolvedCaption } : {}) },
    previous: previous ? [...previous.previous, { transfer: previous.descriptor.transfer, proof: previous.descriptor.proof }] : [],
  };
  if (!previous) await writeMedia(mediaKey(self, peer, id), jpeg);
  await Local.write(uploadKey(self, transfer), pack(sealed.ciphertext));
  await putOut(self, job, previous);
  if (previous?.phase === 'upload' || previous?.phase === 'idle') await Local.write(uploadKey(self, previous.descriptor.transfer), null);
  await showOutgoing(job);
  await driveOutgoing(self, token, job, identity);
}

async function showOutgoing(job: Outgoing) {
  const { peer, timestamp, descriptor: { id, transfer, caption } } = job;
  const photo: PhotoView = job.permissionDenied
    ? { state: 'permissionRequired', transfer, expiresAt: job.descriptor.expiresAt || undefined }
    : { state: 'uploading', transfer };
  const existing = (await getMessages(peer)).find(m => m.id === id);
  if (existing) {
    if (existing.photo?.transfer !== transfer || existing.photo?.state === 'queuedOffline' || (job.permissionDenied && existing.photo?.state !== photo.state)) {
      await editMessages(peer, (messages) => {
        const i = messages.findIndex((m) => m.id === id);
        if (i >= 0) messages[i] = { ...messages[i], photo, ...(caption ? { caption } : {}) };
      });
    }
  } else {
    await editMessages(peer, msgs => { msgs.push({ id, isSent: true, timestamp, text: 'Photo', ...(caption ? { caption } : {}), photo }); });
    await upsertContact(peer, { lastMessage: photoPreview(caption), updatedAt: timestamp });
  }
}

export function sendPhoto(
  peer: string,
  jpegBase64: string,
  captionOrOptions?: string | SendOptions,
  maybeOptions?: SendOptions,
): Promise<void> {
  let rawCaption: string | undefined;
  let options: SendOptions | undefined;
  if (typeof captionOrOptions === 'string') {
    rawCaption = captionOrOptions;
    options = maybeOptions;
  } else {
    options = captionOrOptions;
  }
  let caption: string | undefined;
  if (rawCaption !== undefined) {
    caption = Protocol.normalizePhotoCaption(rawCaption);
    if (caption !== undefined && caption.length > Protocol.MAX_PHOTO_CAPTION_LENGTH) {
      return Promise.reject(new Error(`Photo caption must be ${Protocol.MAX_PHOTO_CAPTION_LENGTH} characters or less.`));
    }
  }
  if (!options?.queueOffline) {
    return exclusive(async () => stagePhoto(await selfId(), peer, Protocol.newPhotoId(), jpegBase64, undefined, caption));
  }
  const generation = accountGeneration;
  return exclusive(async () => {
    const self = await selfId();
    checkAccount(generation);
    const contact = await loadContact(peer);
    if (contact?.trustRequired) {
      throw new Error('Verify this contact’s security code before sending.');
    }
    Protocol.validatePhotoBase64(jpegBase64);
    const id = Protocol.newPhotoId();
    const timestamp = Date.now();
    const sender = identityTag(await getIdentity());
    await OfflineQueue.enqueueItem(self, {
      kind: 'photo',
      id,
      peer,
      ...(caption ? { caption } : {}),
      queuedAt: timestamp,
      relay: getApiUrl(),
      sender,
      ...(contact?.fingerprint ? { expectedFingerprint: contact.fingerprint } : {}),
    });
    try {
      await writeMedia(mediaKey(self, peer, id), jpegBase64);
    } catch (error) {
      await OfflineQueue.removeItem(self, peer, id).catch(() => undefined);
      throw error;
    }
    await editMessages(peer, msgs => {
      msgs.push({ id, isSent: true, timestamp, text: 'Photo', ...(caption ? { caption } : {}), photo: { state: 'queuedOffline', transfer: '' } });
    });
    await upsertContact(peer, { lastMessage: photoPreview(caption), updatedAt: timestamp });
    notifyQueueChange();
  }, generation);
}

export function retryPhoto(peer: string, id: string): Promise<void> {
  return exclusive(async () => {
    const self = await selfId();
    const old = (await jobs(self)).out.find(j => j.peer === peer && j.descriptor.id === id);
    const jpeg = await getPhotoData(peer, id);
    if (!jpeg) throw new Error('Photo no longer available for retry.');
    if (!old) {
      const row = await chatRow(peer, id);
      if (row?.photo && row.photo.transfer === '' && (row.photo.state === 'failed' || row.photo.state === 'permissionRequired')) {
        return stagePhoto(self, peer, id, jpeg);
      }
      throw new Error('Photo no longer available for retry.');
    }
    if (old.permissionDenied) {
      const token = await authToken();
      // Admission of the blob and admission of its descriptor are separate.
      // Reuse the original transfer unless the relay says it has expired.
      if (old.phase !== 'upload') {
        const status = await Photos.photoStatus(token, old.descriptor.transfer).catch(error => {
          if (error instanceof api.ApiError && error.status === 404 && Date.now() >= old.descriptor.expiresAt) return null;
          throw error;
        });
        if (status?.state === 'DELIVERED' && status.receipt === old.descriptor.proof) {
          return finishOutgoing(self, old, 'delivered');
        }
        if (!status || status.state === 'EXPIRED') return stagePhoto(self, peer, id, jpeg, old);
      }
      return driveOutgoing(self, token, old, undefined, true);
    }
    // Check again at the user action: a real receipt wins even after the deadline.
    if (old.phase === 'status' || old.phase === 'expired') {
      await advanceOutgoing(self, await authToken(), old).catch(() => undefined);
      const current = (await jobs(self)).out.find(j => j.descriptor.transfer === old.descriptor.transfer);
      if (!current || current.phase !== 'expired') return; // A stale Retry tap must not supersede a queued send.
    }
    // stagePhoto atomically retains any unconfirmed old POST. Never rewind its session.
    await stagePhoto(self, peer, id, jpeg, old);
  });
}

type Received = {
  session: string; text: string; fingerprint: string; remoteIdentityKey?: string; usedOneTimePreKeyId?: number; usedOneTimeKemPreKeyId?: number;
  secondary?: boolean; archive?: string; archived?: string[]; previousFingerprint?: string;
};

async function receive(self: string, identity: string, e: Envelope): Promise<Received | null | 'check-sender' | 'superseded'> {
  const { senderUserId: peer, content } = e;
  const session = await loadSession(peer);
  const contact = await loadContact(peer);
  const known = contact?.fingerprint;
  // Successful decryption authenticates a branch, not its continued ownership
  // of this account. An archived branch cannot announce a phone change.
  const decryptPinned = async (branch: string) => {
    const result = await call('decrypt', { session: branch, content });
    return result && (!known || result.fingerprint === known) ? result : null;
  };
  if (session) {
    const primary = await decryptPinned(session);
    if (primary) return primary;
    const crossed = await Store.getValue(K.crossed(peer));
    if (crossed) {
      const secondary = await decryptPinned(crossed);
      if (secondary) return { ...secondary, secondary: true };
    }
    const archived = await loadArchived(peer);
    for (const old of archived) {
      const other = await decryptPinned(old);
      if (other) return { ...other, archived: [session, ...archived.filter(s => s !== old)].slice(0, ARCHIVED_SESSIONS) };
    }
  }
  const info = await call('inspect', { content });
  if (!info || info.initial !== (e.type === 'INITIAL')) return null;
  // A valid ratchet envelope may need a handshake elsewhere in the queue.
  if (!info.initial) throw new Error('No matching session yet');
  const otk = info.oneTimePreKeyId === undefined ? null : await Store.getValue(K.otk(info.oneTimePreKeyId));
  const signedPreKey = await Store.getValue(K.signed(info.signedPreKeyId));
  const kemPreKey = await Store.getValue(K.kem(info.kemPreKeyId));
  if (!signedPreKey || !kemPreKey || (info.oneTimePreKeyId !== undefined && !otk)) throw new Error('Receive keys unavailable');
  const result = await call('respond', { identity, signedPreKey, kemPreKey, oneTimePreKey: otk ?? undefined, content });
  if (!result) return null;
  const previous = session ? await call('sessionPeer', { session }) : null;
  if ((previous && result.fingerprint !== previous.fingerprint) || (known && known !== result.fingerprint)) {
    // A delayed INITIAL signed by an old phone is authentic, too. Only the
    // current registered identity may replace the pin. Don't consume a prekey
    // or write the receive journal for a stale/temporarily unverifiable peer.
    const { identityKey } = await api.pendingSenderIdentity(await authToken(), e.id);
    const current = await call('bundlePeer', { identityKey });
    if (current.fingerprint !== result.fingerprint) {
      // A mismatch alone is not discard authority. Require both a fresh relay lookup
      // and an independent comparison of the current phone before offering review.
      return known && known === current.fingerprint && contact.verifiedFingerprint === known &&
        !contact.trustRequired && !contact.rejectedFingerprint ? 'superseded' : 'check-sender';
    }
    return { ...result, previousFingerprint: previous?.fingerprint };
  }
  if (!session) return result;
  if (!previous?.pending) return { ...result, archived: [session, ...await loadArchived(peer)].slice(0, ARCHIVED_SESSIONS) };
  // Simultaneous initiations with the same identity keep a deterministic sending branch.
  return self < peer ? { ...result, secondary: true } : { ...result, archive: session };
}

type InboxRecord = {
  peer: string; envelopeId: number; username?: string | null; timestamp: number; localId: string;
  result: Received; descriptor: Protocol.PhotoDescriptor | null; duplicate: boolean; photoEnvelope?: string;
};
const inboxKey = (self: string) => `inbox_commit_${scope(self)}`;
const writeJournal = (self: string, record: InboxRecord | null) =>
  updateFile<InboxRecord | null>(inboxKey(self), null, () => record);

// Redo every step idempotently. No plaintext/control is discarded until the
// bubble, media job, contact, dedupe marker and new private state are all durable.
async function finishReceive(self: string, record: InboxRecord) {
  const { peer, result, descriptor, localId, envelopeId, timestamp, duplicate } = record;
  const changed = await recordIdentity(peer, result.fingerprint, record.username, result.previousFingerprint, result.remoteIdentityKey);
  if (!changed && result.archived) await saveArchived(peer, result.archived);
  if (result.archive) await Store.saveValue(K.crossed(peer), result.archive);
  if (result.secondary) await Store.saveValue(K.crossed(peer), result.session);
  else await saveSession(peer, result.session);
  if (result.usedOneTimePreKeyId !== undefined) await Store.deleteValue(K.otk(result.usedOneTimePreKeyId));
  if (result.usedOneTimeKemPreKeyId !== undefined) await Store.deleteValue(K.kem(result.usedOneTimeKemPreKeyId));
  const decoded = descriptor ? null : Reply.decodeReply(Protocol.unescapePhotoText(result.text));
  const text = descriptor ? 'Photo' : decoded!.text;
  const caption = descriptor?.caption;
  const lastMessage = descriptor ? photoPreview(caption) : text;
  const replyTo = decoded?.replyTo;
  const photo: PhotoView | undefined = descriptor ? { state: 'waiting', transfer: descriptor.transfer, expiresAt: descriptor.expiresAt } : undefined;
  // A replacement may arrive before the old download job has run after a
  // restart. Rescue any already validated/stored attempt before replacing it.
  if (descriptor && duplicate) {
    const priorJob = (await jobs(self)).incoming.find(j => j.peer === peer && j.localId === localId && !j.saved);
    if (priorJob && matches(await readMedia(mediaKey(self, peer, localId)), priorJob.descriptor)) {
      const d = priorJob.descriptor;
      await photoView(peer, localId, { state: 'delivered', transfer: d.transfer, expiresAt: d.expiresAt });
      await editJobs(self, old => ({ ...old, incoming: old.incoming.map(j => j === priorJob ? { ...j, saved: true } : j) }));
    }
  }
  const prior = (await getMessages(peer)).find(m => m.id === localId)?.photo;
  const stale = descriptor && prior?.expiresAt && prior.expiresAt > descriptor.expiresAt;
  const wireId = !descriptor && Number.isSafeInteger(envelopeId) && envelopeId > 0 ? String(envelopeId) : undefined;
  await editMessages(peer, msgs => {
    const i = msgs.findIndex(m => m.id === localId);
    if (i < 0) msgs.push({ id: localId, ...(wireId && { wireId }), isSent: false, timestamp, text, ...(caption && { caption }), ...(replyTo && { replyTo }), ...(photo && { photo }) });
    else if (!stale && photo && msgs[i].photo?.state !== 'delivered') {
      const next: ChatMessage = { ...msgs[i], photo };
      if (caption) next.caption = caption;
      else delete next.caption;
      msgs[i] = next;
    }
  });
  if (descriptor) {
    if (!stale) await editJobs(self, old => ({ ...old, incoming: [
      ...old.incoming.filter(j => j.peer !== peer || j.localId !== localId || (j.saved && j.descriptor.transfer !== descriptor.transfer)),
      { peer, localId, descriptor, saved: false },
    ] }));
    // The relay may assign a second ID to a POST whose response was lost.
    // Only consider *exact* ciphertext already authenticated for this peer.
    const key = `photo_replays_${scope(self)}`;
    const known = await Local.read<{ peer: string; content: string }[]>(key, []);
    await Local.write(key, [...known.filter(r => r.peer !== peer || r.content !== record.photoEnvelope),
      { peer, content: record.photoEnvelope! }].slice(-500));
  }
  if (!duplicate) {
    await editContact(peer, current => {
      const c = visibleContact(peer, current, record.username, timestamp);
      // Recording a first pin can create an empty contact after the journal timestamp.
      return { ...c, username: record.username || c.username, lastInboxId: envelopeId,
        unread: c.lastInboxId === envelopeId ? c.unread : c.unread + 1,
        lastMessage: !c.lastMessage || timestamp >= c.updatedAt ? lastMessage : c.lastMessage,
        updatedAt: Math.max(c.updatedAt, timestamp) };
    });
  }
  const processed = await Local.read<number[]>(K.processed, []);
  await Local.write(K.processed, [...processed.filter(i => i !== envelopeId), envelopeId].slice(-500));
  await writeJournal(self, null);
}

async function recoverInbox(self: string) {
  const record = await committed<InboxRecord | null>(inboxKey(self), null);
  if (record) await finishReceive(self, record);
}

type Envelope = Awaited<ReturnType<typeof api.pendingEnvelopes>>[number];
type InboxOutcome = 'received' | 'duplicate' | 'retry' | 'unreadable' | 'check-sender' | 'superseded';
async function acceptEnvelope(self: string, identity: string, e: Envelope): Promise<InboxOutcome> {
  if (!Number.isSafeInteger(e.id) || e.id <= 0) throw new Error('Cannot safely identify this envelope ID.');
  const peer = e.senderUserId;
  if ((await Local.read<number[]>(K.processed, [])).includes(e.id)) return 'duplicate';
  const known = await Local.read<{ peer: string; content: string }[]>(`photo_replays_${scope(self)}`, []);
  if (known.some(r => r.peer === peer && r.content === e.content)) return 'duplicate';
  let result: Awaited<ReturnType<typeof receive>>;
  try { result = await receive(self, identity, e); }
  catch { return 'retry'; } // No discard authority from a failed lookup, local read or stopped engine.
  if (typeof result === 'string') return result;
  if (!result) return 'unreadable';
  const descriptor = Protocol.decodePhoto(result.text);
  const messages = await getMessages(peer);
  let localId = descriptor?.id ?? newId();
  // A peer controls descriptor.id, not local row or media ownership.
  if (descriptor && messages.some(m => m.id === localId && (m.isSent || !m.photo))) localId = `in-${localId}`;
  const record: InboxRecord = { peer, envelopeId: e.id, username: e.senderUsername, localId, result, descriptor,
    timestamp: Date.now(), duplicate: messages.some(m => m.id === localId), photoEnvelope: descriptor ? e.content : undefined };
  await writeJournal(self, record);
  await finishReceive(self, record);
  return 'received';
}

let capability: { self: string; next: number; pending: Promise<void> } | undefined;
function advertise(self: string, token: string): Promise<void> {
  if (capability?.self === self && Date.now() < capability.next) return capability.pending;
  const entry = { self, next: Infinity, pending: Promise.resolve() };
  entry.pending = Promise.resolve().then(() => Photos.enablePhotos(token)).catch(() => { entry.next = Date.now() + 60_000; });
  capability = entry;
  return entry.pending;
}

const inFlight = new Set<string>();
async function downloadJob(self: string, token: string, job: Incoming) {
  const { peer, localId, descriptor: d } = job;
  const generation = accountGeneration;
  const isJob = (j: Incoming) => j.peer === peer && j.localId === localId && j.descriptor.transfer === d.transfer;
  const active = async () => (await jobs(self)).incoming.some(isJob);
  const remove = () => editJobs(self, old => ({ ...old, incoming: old.incoming.filter(j => !isJob(j)) }));
  const mark = async (state: PhotoView['state']) => {
    const row = (await getMessages(peer)).find(m => m.id === localId);
    if (row?.photo?.state !== 'delivered') await photoView(peer, localId, { state, transfer: d.transfer, expiresAt: d.expiresAt });
  };
  let validating = false;
  let saved = job.saved;
  try {
    if (!saved) {
      const name = mediaKey(self, peer, localId);
      const file = await readMedia(name);
      let jpeg: string | undefined;
      if (!matches(file, d)) {
        const bytes = await Photos.downloadPhoto(token, d.transfer);
        validating = true;
        jpeg = await Protocol.openPhoto(bytes, d, peer, self);
        validating = false;
      }
      saved = await exclusive(async () => {
        if (!(await active())) return false;
        if (jpeg !== undefined) await writeMedia(name, { jpeg, attempt: d });
        else if (!matches(await readMedia(name), d)) return false;
        await mark('delivered');
        await editJobs(self, old => ({ ...old, incoming: old.incoming.map(j => isJob(j) ? { ...j, saved: true } : j) }));
        return true;
      }, generation);
      if (!saved) return;
    }
    // 'saved' is a write-ahead ACK job, not merely a file that happened to exist.
    await Photos.ackPhoto(token, d.transfer, d.proof);
    await exclusive(async () => {
      if (!(await active())) return;
      await mark('delivered'); await remove();
    }, generation);
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (validating || status === 410 || (status === 404 && Date.now() >= d.expiresAt)) {
      await exclusive(async () => {
        if (!(await active())) return;
        await mark(saved ? 'delivered' : validating ? 'failed' : 'expired'); await remove();
      }, generation);
    } else defer(d.transfer, 10_000);
  }
}

async function scheduleDownloads(self: string, token: string) {
  for (const job of (await jobs(self)).incoming) {
    const transfer = job.descriptor.transfer;
    if (!due(transfer) || inFlight.has(transfer) || inFlight.size >= 2) continue;
    inFlight.add(transfer);
    void downloadJob(self, token, job).catch(() => defer(transfer)).finally(() => inFlight.delete(transfer));
  }
}

export async function pollMessages(): Promise<number> {
  const generation = accountGeneration;
  const account = await getAccount();
  if (!account) return 0;
  const self = account.userId;
  // Replay local write-ahead records even when the relay is unreachable.
  await exclusive(flushPendingOutbox, generation);
  const token = await authToken();
  await advertise(self, token);
  const envelopes = (await api.pendingEnvelopes(token)).sort((a, b) => a.id - b.id);
  if (generation !== accountGeneration || erasingAccount) return 0;
  return exclusive(async () => {
    const identity = await getIdentity();
    let received = 0;
    let ackFailed = false;
    for (const envelope of envelopes) {
      const accepted = await acceptEnvelope(self, identity, envelope);
      if (accepted !== 'received' && accepted !== 'duplicate') continue;
      if (accepted === 'received') received++;
      try { await api.acknowledge(token, envelope.id); }
      catch { ackFailed = true; } // Redelivery uses the durable processed marker.
    }
    await flushOfflineQueue(self);
    await scheduleDownloads(self, token);
    for (const job of (await jobs(self)).out) {
      if ((job.phase === 'idle' && job.previous.length === 0) || !due(job.descriptor.transfer)) continue;
      // A previous job in this snapshot may have invalidated the entire peer.
      if (!(await jobs(self)).out.includes(job)) continue;
      await showOutgoing(job);
      try { await driveOutgoing(self, token, job); }
      catch (error) {
        // Never prepare another envelope while this session update is in doubt.
        // Non-ratchet failures remain independently retryable.
        const remaining = await jobs(self);
        if (api.hasCode(error, 'ACCOUNT_INACTIVE') || remaining.out.some(j => j.phase === 'commit')) throw error;
        // Cancellation itself may have failed partway. Don't run sibling
        // jobs or superseded POSTs before re-entering the recovery barrier.
        const unfinished = remaining.out.some(j => j.peer === job.peer) ||
          remaining.pendingPosts.some(p => p.envelope.recipientUserId === job.peer);
        if (unfinished && (await loadContact(job.peer))?.trustRequired) throw error;
      }
    }
    for (const post of (await jobs(self)).pendingPosts) {
      if (!due(post.transfer) || !(await jobs(self)).pendingPosts.includes(post)) continue;
      try {
        await api.sendEnvelope(token, post.envelope, { photoTransferId: post.transfer });
        await editJobs(self, old => ({ ...old, pendingPosts: old.pendingPosts.filter(p => p.transfer !== post.transfer) }));
        nextCheck.delete(post.transfer);
      } catch (error) {
        if (api.hasCode(error, 'ACCOUNT_INACTIVE')) throw error;
        if (api.hasCode(error, api.IDENTITY_CHANGED)) await rejectIdentity(post.envelope.recipientUserId);
        else if (error instanceof api.ApiError && error.status === 403) {
          // The logical photo has already been superseded. Don't replay this old
          // descriptor after a new grant or touch its already-spent ratchet step.
          await editJobs(self, old => ({ ...old, pendingPosts: old.pendingPosts.filter(p => p.transfer !== post.transfer) }));
          nextCheck.delete(post.transfer);
        } else defer(post.transfer);
      }
    }
    if (ackFailed) throw new Error('Could not acknowledge all messages.');
    return received;
  }, generation);
}

let replenishing: Promise<void> | null = null;

// Key generation runs in the crypto engine and must not block chat edits or ratchet operations.
export function replenishPreKeys(): Promise<void> {
  if (replenishing) return replenishing;
  const run = replenish().finally(() => { if (replenishing === run) replenishing = null; });
  replenishing = run;
  return replenishing;
}

async function replenish(): Promise<void> {
  const generation = accountGeneration;
  const token = await authToken();
  const counts = await api.keyCount(token);
  checkAccount(generation);
  const ecMissing = counts.oneTimePreKeys < ONE_TIME_LOW_WATERMARK
    ? Math.min(ONE_TIME_TARGET - counts.oneTimePreKeys, 100)
    : 0;
  const kemMissing = counts.oneTimeKemPreKeys < ONE_TIME_LOW_WATERMARK
    ? Math.min(ONE_TIME_TARGET - counts.oneTimeKemPreKeys, 100)
    : 0;
  if (ecMissing <= 0 && kemMissing <= 0) return;

  const counters = await Local.read<Counters>(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET });
  const keys = await call('oneTimes', {
    identity: await getIdentity(),
    signedPreKey: (await Store.getValue(K.signed(1))) ?? '',
    lastResort: (await Store.getValue(K.kem(1))) ?? '',
    ecStart: counters.ec,
    ecCount: ecMissing,
    kemStart: counters.kem,
    kemCount: kemMissing,
  });
  await enqueue(async () => {
    checkAccount(generation);
    // Reserve the IDs first so even a partial key write remains discoverable on erasure.
    await Local.write(K.counters, { ec: counters.ec + ecMissing, kem: counters.kem + kemMissing });
    await saveKeys(keys.oneTimePreKeys, K.otk);
    await saveKeys(keys.oneTimeKemPreKeys, K.kem);
  });
  checkAccount(generation);
  await api.uploadOneTimes(token, keys.upload);
}
// --- moving the account to a new phone ---------------------------------------------------------
export { parseTransferQr, type TransferTarget } from './TransferProtocol';

type StagedTransfer = { account: Account; transferId: string; receipt?: string };
type PendingTransfer = {
  identity: string; upload: PublicKeyUpload; secret: string; relay: string; staged?: StagedTransfer;
};
const readTransfer = () => Local.read<PendingTransfer | null>(K.pendingTransfer, null);

/** Resume receipt checks even if the app was closed after uploading the archive. */
export async function pendingPhoneMove(): Promise<'receiving' | TransferApproval | undefined> {
  const account = await getAccount();
  if (!account) return (await readTransfer())?.staged ? 'receiving' : undefined;
  const move = await Local.read<(TransferApproval & { relay: string; userId: string }) | null>(K.outgoingMove, null);
  if (move && move.relay === getApiUrl() && move.userId === account.userId &&
      Date.now() < move.expiresAt + 24 * 60 * 60_000) return move;
}

/** What the new phone shows: the QR payload and a safety code to compare on both screens. */
export type TransferOffer = { qr: string; identityKey: string; safetyCode: string };

/** This phone's safety number. Contacts see the same number for us, e.g. after a phone switch. */
export async function getOwnSafetyNumber(): Promise<string> {
  return call('ownFingerprint', { identity: await getIdentity() });
}

/** Old phone: validates a scanned key and computes the safety code to compare with the new phone. */
export async function describeTransferKey(target: TransferTarget): Promise<{ safetyCode: string }> {
  await call('bundlePeer', { identityKey: target.identityKey });
  return { safetyCode: safetyCode(target) };
}

/** New phone: creates (or resumes) the keys it will take the account over with. */
export function startReceivingTransfer(): Promise<TransferOffer> {
  // Transfer and signup must not write two different identities to the same phone.
  return enqueue(prepareReceivingTransfer);
}

async function prepareReceivingTransfer(): Promise<TransferOffer> {
  if (await erasurePending() || await getAccount()) throw new Error('This phone already has an account.');
  if (await readRegistration()) throw new Error('Finish the pending registration first.');
  let pending = await readTransfer();
  if (!pending?.secret) {
    const keys = await createKeys();
    pending = { identity: keys.identity, upload: keys.upload, secret: newTransferSecret(), relay: getApiUrl() };
    await Local.write(K.pendingTransfer, pending);
  }
  if (pending.relay !== getApiUrl()) throw new Error('Restore the original server in Settings.');
  const target = { identityKey: pending.upload.identityKey, secret: pending.secret };
  return { qr: transferQr(target), identityKey: target.identityKey, safetyCode: safetyCode(target) };
}

export class TransferRestoreError extends Error {}

export function completeReceivingTransfer(onRestore?: () => void): Promise<Account | null> {
  return enqueue(() => finishReceivingTransfer(onRestore));
}

async function finishReceivingTransfer(onRestore?: () => void): Promise<Account | null> {
  if (await erasurePending()) throw new Error('Erasing local account');
  const pending = await readTransfer();
  if (!pending?.secret || pending.relay !== getApiUrl()) throw new Error('No transfer on this server.');
  if (await Store.getValue(K.identity) !== pending.identity) throw new TransferRestoreError('Missing local transfer keys.');
  let staged = pending.staged;
  if (!staged?.receipt) {
    let archive: Awaited<ReturnType<typeof api.transferHistory>>;
    try {
      archive = await api.transferHistory(pending.upload.identityKey);
    } catch (e) {
      if (!(e instanceof api.ApiError && e.status === 404)) throw e;
      if (!staged) return null;
      throw new TransferRestoreError('This move ended. Cancel and start a new move on both phones.');
    }
    onRestore?.();
    const { userId, username, transferId } = archive;
    if (staged && staged.transferId !== transferId) {
      throw new TransferRestoreError('Cancel the previous move before starting another.');
    }
    try {
      const { history, receipt } = openHistory({ identityKey: pending.upload.identityKey, secret: pending.secret }, archive);
      staged = { account: { userId, username }, transferId };
      // Block signup before the first file write. Only release the proof after all files commit.
      await Local.write(K.pendingTransfer, { ...pending, staged });
      await importHistory(userId, history);
      staged = { ...staged, receipt };
      await Local.write(K.pendingTransfer, { ...pending, staged });
    } catch (cause) {
      throw new TransferRestoreError('Could not verify or save your chats. Check free space and retry.', { cause });
    }
  } else {
    onRestore?.();
  }
  const { account, transferId, receipt } = staged;
  if (!receipt) throw new Error('Missing chat transfer receipt.');
  try {
    const moved = await api.completeTransfer(pending.upload, transferId, receipt);
    if (moved?.userId !== account.userId || moved.username !== account.username) {
      throw new Error('Unexpected account transfer response.');
    }
  } catch (e) {
    if (!(e instanceof api.ApiError && e.status === 404)) throw e;
    // Completion may have committed before a timeout or process death. Never infer success
    // from the missing archive, and never discard the new identity on an ambiguous response.
    const confirmed = await api.transferReceipt(transferId);
    if (confirmed !== null && confirmed !== receipt) throw new TransferRestoreError('The move could not be verified.');
    if (!confirmed) {
      const token = await call('authToken', { identity: pending.identity, userId: account.userId, ttlSeconds: TOKEN_TTL_SECONDS });
      try {
        await api.accountAccess(token);
      } catch (error) {
        if (!(error instanceof api.ApiError && (error.status === 400 || error.status === 401))) throw error;
        await Local.write(K.pendingTransfer, { ...pending, staged: { account, transferId } });
        throw new TransferRestoreError('This move ended. Cancel and start again on both phones.');
      }
    }
  }
  await Store.saveValue(K.account, JSON.stringify(account));
  await Local.write(K.pendingTransfer, null);
  identityCache = pending.identity;
  accountCache = account;
  tokenCache = null;
  notify();
  return account;
}

export function cancelReceivingTransfer(): Promise<Account | undefined> {
  return enqueue(async () => {
    const account = await getAccount();
    if (account) return account;
    const pending = await readTransfer();
    if (pending?.staged?.receipt) {
      throw new TransferRestoreError('Finish restoring your account before leaving this screen.');
    }
    if (pending?.staged) await wipeChatFiles();
    else await Local.write(K.pendingTransfer, null);
    return undefined;
  });
}

export type TransferStep = 'locking' | 'fetching' | 'encrypting' | 'approving';
export type TransferApproval = { expiresAt: number; transferId: string; receipt: string };

/** Review only this page of IDs. No discard permission is persisted across attempts. */
export class UnreadableEnvelopes extends Error {
  constructor(public readonly ids: readonly number[], public readonly previousPhoneIds: readonly number[] = []) {
    super('Some waiting messages could not be read.');
  }
}

/**
 * Old phone: drain pending messages before signing the snapshot and the new identity together.
 * Keep watching for completion if neither the approval nor its cancellation can be confirmed.
 */
export async function approveTransfer(
  target: TransferTarget,
  onStep: (step: TransferStep) => void = () => {},
  discardIds: readonly number[] = [],
  previousPhoneIds: readonly number[] = [],
): Promise<TransferApproval> {
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  const generation = accountGeneration;
  onStep('locking');
  const token = await authToken();
  const challenge = await api.transferChallenge(token);
  let submitted: TransferApproval | undefined;
  try {
    onStep('fetching');
    await drainInbox(account.userId, token, discardIds, previousPhoneIds, generation);
    onStep('encrypting');
    const { transferId, nonce, expiresAt } = challenge;
    const newIdentityKey = target.identityKey;
    const history = await exclusive(async () => {
      if ((await jobs(account.userId)).incoming.some(job => !job.saved)) {
        throw new Error('Waiting for incoming photos. Let them finish downloading, then try again.');
      }
      if (await OfflineQueue.hasQueuedItems(account.userId)) {
        throw new Error('You have unsent queued messages. Wait for them to send or cancel them before moving to a new phone.');
      }
      return exportHistory(account.userId);
    }, generation);
    const { ciphertext, digest, receipt, receiptHash } = sealHistory(target, { ...account, transferId }, history);
    onStep('approving');
    const payload = ['D5-ACCOUNT-TRANSFER-v2', account.userId, transferId, nonce, newIdentityKey, receiptHash, digest].join('\n');
    const signature = await call('signTransfer', { identity: await getIdentity(), payload });
    const approval = { expiresAt, transferId, receipt };
    await Local.write(K.outgoingMove, { ...approval, userId: account.userId, relay: getApiUrl() });
    submitted = approval;
    await api.approveTransfer(token, { transferId, newIdentityKey, signature, ciphertext, receiptHash });
    return approval;
  } catch (e) {
    try {
      await api.cancelTransfer(token);
    } catch (cause) {
      if (submitted) return submitted;
      throw new Error('Could not cancel the move. Your account may stay paused for up to ten minutes.', { cause });
    }
    if (submitted) await Local.write(K.outgoingMove, null);
    if (e instanceof api.ApiError && e.status === 404) throw new Error('Update the server and both phones to move chats.');
    if (e instanceof api.ApiError && e.status === 413) throw new Error('The server rejected the size of this chat archive.');
    throw e;
  }
}

async function drainInbox(self: string, token: string, discardIds: readonly number[], previousPhoneIds: readonly number[], generation: number) {
  const identity = await getIdentity();
  let reviewed = discardIds;
  const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, i) => id === b[i]);
  // Fetch and classify each page inside the same ratchet queue as decryption.
  const drainPage = async () => {
    const page = (await api.pendingEnvelopes(token)).sort((a, b) => a.id - b.id);
    const unreadable: number[] = [];
    const previousPhones: number[] = [];
    let checkSender: string | undefined;
    let deferred = 0;
    for (const e of page) {
      const accepted = await acceptEnvelope(self, identity, e);
      if (accepted === 'received' || accepted === 'duplicate') await api.acknowledge(token, e.id);
      else if (accepted === 'unreadable' || accepted === 'superseded') {
        unreadable.push(e.id);
        if (accepted === 'superseded') previousPhones.push(e.id);
      } else {
        deferred++;
        if (accepted === 'check-sender') checkSender ??= e.senderUsername ? `@${e.senderUsername}` : 'the sender';
      }
    }
    await scheduleDownloads(self, token);
    if (deferred && deferred + unreadable.length === page.length) {
      if (checkSender) throw new Error(`Ask ${checkSender} to message you from their current phone. Compare security codes in the chat, then retry the move.`);
      throw new Error('Could not verify or open all waiting messages. Please retry.');
    }
    if (unreadable.length && unreadable.length === page.length) {
      if (!same(unreadable, reviewed) || !same(previousPhones, previousPhoneIds)) {
        throw new UnreadableEnvelopes(unreadable, previousPhones);
      }
      reviewed = []; // Consent is single-use, never a flag applying to subsequent pages.
      for (const id of unreadable) await api.acknowledge(token, id);
    }
    return page.length > 0;
  };
  // A later envelope may unlock an earlier one. Re-fetch after each page that made progress.
  while (await exclusive(drainPage, generation)) { /* keep draining */ }
}

/** Old phone: aborts an approved transfer that the new phone hasn't completed yet. */
export async function cancelTransfer(): Promise<void> {
  await api.cancelTransfer(await authToken());
  await Local.write(K.outgoingMove, null);
}

export async function transferState(approval: TransferApproval): Promise<'waiting' | 'moved' | 'expired'> {
  const receipt = await api.transferReceipt(approval.transferId);
  if (receipt === approval.receipt) return 'moved';
  if (receipt !== null) throw new Error('Invalid transfer receipt.');
  if (Date.now() <= approval.expiresAt) return 'waiting';
  await api.accountStatus(await authToken());
  await Local.write(K.outgoingMove, null);
  return 'expired';
}

/** Finish an interrupted move before the app reads profile data or starts polling. */
export async function resumeAccountErasure(): Promise<void> {
  if (await erasurePending()) await forgetMovedAccount();
}

/** Old phone: keep the encrypted key index until every indexed secret is gone. */
export function forgetMovedAccount(): Promise<void> {
  if (erasure) return erasure;
  erasingAccount = true;
  erasure = enqueue(async () => {
    await contactEdits;
    const phase = await erasurePhase();
    if (phase !== 'files') {
      if (phase === null) await Store.saveValue(K.erasure, 'keys');
      const contacts = await loadContacts();
      const counters = await Local.read<Counters>(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET });
      await Store.deleteValue(K.invitation);
      await Store.deleteValue(K.identity);
      await Store.deleteValue(K.signed(1));
      await Store.deleteValue(K.kem(1));
      for (let id = 2; id < counters.ec; id++) await Store.deleteValue(K.otk(id));
      for (let id = 2; id < counters.kem; id++) await Store.deleteValue(K.kem(id));
      for (const { userId } of contacts) await forgetPeerSessions(userId);
      // A partial directory deletion can make contacts/counters unreadable.
      await Store.saveValue(K.erasure, 'files');
    }
    await wipeChatFiles();
    await Store.deleteValue(K.account);
    await Store.deleteValue(K.erasure);
    accountCache = null;
    tokenCache = null;
    identityCache = null;
    replenishing = null;
    capability = undefined;
    grantWrites.clear();
    autoGrantedPeers.clear();
    autoGrantPending.clear();
    grantEpoch.clear();
    sessionCache.clear();
    nextCheck.clear();
    recovered.clear();
    sending.clear();
    accountGeneration++;
    erasingAccount = false;
    notify();
    notifyQueueChange();
  }).finally(() => { erasure = undefined; });
  return erasure;
}
