import { call } from '../crypto/engine';
import type { StoredKey } from '../crypto/core';
import type { PublicKeyUpload } from 'signal-protocol-react-lib';
import * as api from './api';
import { DEVICE_ID } from './config';
import * as Local from './LocalStore';
import * as Store from './StoreKeys';
import * as Protocol from './PhotoProtocol';
import * as Reply from './ReplyProtocol';
import * as Photos from './PhotoApi';
import { committed, updateFile, readMedia, writeMedia, matches } from './ChatFiles';
import { jobs, editJobs, putOut, mediaKey, uploadKey, pack, unpack, scope, type Incoming, type Outgoing, type PhotoView } from './PhotoJobs';

export type { ReplyRef } from './ReplyProtocol';

const ONE_TIME_TARGET = 10;
// Refill to ONE_TIME_TARGET once the server-side pool drops below this.
const ONE_TIME_LOW_WATERMARK = 5;
const TOKEN_TTL_SECONDS = 600;
// Earlier sessions kept per peer, so messages sent on a session that crossed with ours still decrypt.
const ARCHIVED_SESSIONS = 3;

export type Account = { userId: string; username: string };

/** Editable profile details, kept only on this device. The username is not part of it and cannot change. */
export type Profile = { displayName: string; status: string };
export const PROFILE_LIMITS = { displayName: 60, status: 140 };

export type Contact = {
  userId: string;
  name: string;
  username?: string;
  fingerprint?: string;
  /** When the contact last moved to a new phone (their identity key changed). */
  identityChangedAt?: number;
  lastMessage: string;
  updatedAt: number;
  unread: number;
};

export type ChatMessage = {
  id: string;
  text: string;
  isSent: boolean;
  timestamp: number;
  photo?: PhotoView;
  replyTo?: Reply.ReplyRef;
  pending?: boolean;
  failed?: boolean;
  /** System notice instead of a chat message. */
  kind?: 'identity-changed';
  /** For identity-changed notices: the contact's new safety number. */
  fingerprint?: string;
};

// Messages held back while the recipient moves to a new phone; retried on every poll.
type HeldText = { peer: string; id: string; text: string; replyTo?: Reply.ReplyRef };

type Counters = { ec: number; kem: number };

// SecureStore keys (only [A-Za-z0-9._-] allowed) hold private key material.
// Chats, contacts and bookkeeping live in the faster LocalStore.
const K = {
  account: 'account',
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
  pendingTransfer: 'pendingTransfer',
  chat: (peer: string) => `chat_${peer}`,
};

// Serialises all operations touching ratchet state (spec: one operation per session at a time).
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const account = await getAccount();
    if (account) await recoverCommits(account.userId);
    return task();
  });
  queue = run.catch(() => undefined);
  return run;
}

type Listener = () => void;
const listeners = new Set<Listener>();
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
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
  if (!identityCache) {
    const raw = await Store.getValue(K.identity);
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
  if (!accountCache) {
    const raw = await Store.getValue(K.account);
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

// Saves the keys locally first and only then registers the public half.
export async function register(username: string): Promise<Account> {
  // These keys replace any half-finished move from an old phone.
  await Local.write(K.pendingTransfer, null);
  const keys = await createKeys();
  const userId = await api.register(username, keys.upload);
  const account = { userId, username };
  await Store.saveValue(K.account, JSON.stringify(account));
  identityCache = keys.identity;
  accountCache = account;
  return account;
}

const loadContacts = () => Local.read<Contact[]>(K.contacts, []);

export async function getContacts(): Promise<Contact[]> {
  const contacts = await loadContacts();
  return contacts.map((c) => ({ ...c })).sort((a, b) => b.updatedAt - a.updatedAt);
}

// Text ids being delivered by this app run. Anything else still pending (and not
// held in the outbox) was interrupted by the app closing and can only be retried by hand.
const sending = new Set<string>();
const recovered = new Set<string>();

export async function getMessages(peer: string): Promise<ChatMessage[]> {
  if (!recovered.has(peer)) {
    recovered.add(peer);
    await failInterruptedSends(peer);
  }
  return [...await committed<ChatMessage[]>(K.chat(peer), [])];
}

async function failInterruptedSends(peer: string) {
  const held = new Set((await Local.read<HeldText[]>(K.outbox, [])).map(o => o.id));
  const interrupted = (m: ChatMessage) => m.isSent && m.pending && !m.photo && !held.has(m.id) && !sending.has(m.id);
  if (!(await committed<ChatMessage[]>(K.chat(peer), [])).some(interrupted)) return;
  await editMessages(peer, (messages) => {
    for (const [i, m] of messages.entries()) {
      if (interrupted(m)) messages[i] = { ...m, pending: undefined, failed: true };
    }
  });
}

// Contact edits apply synchronously to the latest cached list, so they never wait for crypto or network.
async function editContacts<T>(edit: (contacts: Contact[]) => { result: T; changed: boolean }) {
  await loadContacts();
  const next = (Local.peek<Contact[]>(K.contacts) ?? []).map((c) => ({ ...c }));
  const { result, changed } = edit(next);
  const saved = changed ? Local.write(K.contacts, next) : Promise.resolve();
  if (changed) notify();
  return { result, saved };
}

export async function markRead(peer: string) {
  await editContacts((contacts) => {
    const c = contacts.find((x) => x.userId === peer);
    if (!c || c.unread === 0) return { result: undefined, changed: false };
    c.unread = 0;
    return { result: undefined, changed: true };
  });
}

async function upsertContact(peer: string, patch: Partial<Contact>, incrementUnread = false) {
  return editContacts((contacts) => {
    let c = contacts.find((x) => x.userId === peer);
    if (!c) {
      c = { userId: peer, name: patch.username ?? peer.slice(0, 8), lastMessage: '', updatedAt: Date.now(), unread: 0 };
      contacts.push(c);
    }
    Object.assign(c, patch);
    if (incrementUnread) c.unread++;
    return { result: { ...c }, changed: true };
  });
}

export async function startChat(username: string): Promise<Contact> {
  const peer = await api.lookupUsername(await authToken(), username);
  const { result } = await upsertContact(peer.userId, { username: peer.username });
  return result;
}

export async function renameContact(userId: string, name: string) {
  const alias = name.trim();
  if (!alias || alias.length > 60) throw new Error('Enter a contact name between 1 and 60 characters.');
  await editContacts((contacts) => {
    const contact = contacts.find((item) => item.userId === userId);
    if (!contact) throw new Error('Contact not found.');
    contact.name = alias;
    return { result: undefined, changed: true };
  });
}

export async function getProfile(): Promise<Profile> {
  const saved = await Local.read<Partial<Profile>>(K.profile, {});
  return { displayName: saved.displayName ?? '', status: saved.status ?? '' };
}

export async function updateProfile(changes: Partial<Profile>): Promise<Profile> {
  const current = await getProfile();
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

// Complete invalidation before publishing the new fingerprint. The inbox journal
// may replay after any write, including between the notice and contact commit.
async function recordIdentity(peer: string, fingerprint: string, username?: string | null, previous?: string) {
  const known = (await loadContacts()).find(c => c.userId === peer)?.fingerprint ?? previous;
  if (known === fingerprint) return false;
  if (known) {
    await cancelPhotos(await selfId(), peer);
    await forgetPeerSessions(peer);
    const now = Date.now();
    await editMessages(peer, messages => {
      const latest = messages.filter(m => m.kind === 'identity-changed').at(-1);
      if (latest?.fingerprint !== fingerprint) messages.push({ id: newId(), kind: 'identity-changed', text: '',
        isSent: false, timestamp: now, fingerprint });
    });
    await (await upsertContact(peer, { fingerprint, identityChangedAt: now })).saved;
  } else {
    await (await upsertContact(peer, { fingerprint, ...(username && { username }) })).saved;
  }
  return !!known;
}

async function currentBundlePeer(token: string, peer: string) {
  const bundle = await api.fetchBundle(token, peer, DEVICE_ID);
  return call('bundlePeer', { identityKey: bundle.identityKey });
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Shows the message immediately, then encrypts and sends it in the background.
// The first message to a peer runs the PQXDH handshake against its prekey bundle.
export async function sendText(peer: string, text: string, replyTo?: Reply.ReplyRef): Promise<void> {
  const entry: ChatMessage = {
    id: newId(),
    text,
    isSent: true,
    timestamp: Date.now(),
    pending: true,
    ...(replyTo && { replyTo }),
  };
  void editMessages(peer, (messages) => { messages.push(entry); });
  void upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });

  sending.add(entry.id);
  try {
    await exclusive(() => deliver(peer, entry.id, text, replyTo));
  } finally {
    sending.delete(entry.id);
  }
}

/** Retries a failed sent message in place: texts are re-sent with the same id, photos via retryPhoto. */
export async function retryMessage(peer: string, id: string): Promise<void> {
  const message = (await committed<ChatMessage[]>(K.chat(peer), [])).find(m => m.id === id);
  if (!message || message.photo) return retryPhoto(peer, id);
  if (!message.isSent || !message.failed || sending.has(id)) return;
  sending.add(id);
  try {
    await editMessages(peer, (messages) => {
      const i = messages.findIndex(m => m.id === id);
      if (i >= 0) messages[i] = { ...messages[i], failed: undefined, pending: true };
    });
    await exclusive(() => deliver(peer, id, message.text, message.replyTo));
  } finally {
    sending.delete(id);
  }
}

async function wipeChatData(peer: string): Promise<void> {
  const self = await selfId();
  const existing = await committed<ChatMessage[]>(K.chat(peer), []);
  for (const m of existing) {
    if (m.photo) await writeMedia(mediaKey(self, peer, m.id), null);
  }
  await cancelPhotos(self, peer);
  const outbox = await Local.read<HeldText[]>(K.outbox, []);
  const nextOutbox = outbox.filter((o) => o.peer !== peer);
  if (nextOutbox.length !== outbox.length) await Local.write(K.outbox, nextOutbox);
  await editMessages(peer, (messages) => {
    messages.length = 0;
  });
}

/** Removes a single message (and its local media / pending jobs) and updates the contact preview. */
export function deleteMessage(peer: string, id: string): Promise<void> {
  return exclusive(async () => {
    const existing = await committed<ChatMessage[]>(K.chat(peer), []);
    const target = existing.find((m) => m.id === id);
    if (!target) return;
    if (target.photo) {
      const self = await selfId();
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
    const outbox = await Local.read<HeldText[]>(K.outbox, []);
    const nextOutbox = outbox.filter((o) => o.peer !== peer || o.id !== id);
    if (nextOutbox.length !== outbox.length) await Local.write(K.outbox, nextOutbox);
    await editMessages(peer, (messages) => {
      const index = messages.findIndex((m) => m.id === id);
      if (index >= 0) messages.splice(index, 1);
    });
    const remaining = await committed<ChatMessage[]>(K.chat(peer), []);
    const latest = [...remaining].reverse().find((m) => m.kind !== 'identity-changed');
    await (await editContacts((contacts) => {
      const c = contacts.find((x) => x.userId === peer);
      if (!c) return { result: undefined, changed: false };
      c.lastMessage = latest ? (latest.photo ? 'Photo' : latest.text) : '';
      if (latest) c.updatedAt = latest.timestamp;
      return { result: undefined, changed: true };
    })).saved;
  });
}

/** Clears all messages and local media for a chat while keeping the contact and Signal session. */
export function clearChat(peer: string): Promise<void> {
  return exclusive(async () => {
    await wipeChatData(peer);
    await (await editContacts((contacts) => {
      const c = contacts.find((x) => x.userId === peer);
      if (!c) return { result: undefined, changed: false };
      c.lastMessage = '';
      c.unread = 0;
      return { result: undefined, changed: true };
    })).saved;
  });
}

/** Deletes a chat, its messages, local media, and contact entry while preserving Signal sessions. */
export function deleteChat(peer: string): Promise<void> {
  return exclusive(async () => {
    await wipeChatData(peer);
    // Intentionally preserve Signal sessions (session_, crossed_, archived_): peers still hold an
    // active ratchet session, so future incoming messages from them continue to decrypt cleanly.
    await (await editContacts((contacts) => {
      const index = contacts.findIndex((x) => x.userId === peer);
      if (index < 0) return { result: undefined, changed: false };
      contacts.splice(index, 1);
      return { result: undefined, changed: true };
    })).saved;
  });
}

function markDelivered(peer: string, id: string, patch: Partial<ChatMessage>) {
  return editMessages(peer, (messages) => {
    const i = messages.findIndex((m) => m.id === id);
    if (i >= 0) messages[i] = { ...messages[i], pending: undefined, ...patch };
  });
}

// Encrypts and sends one message. Must run inside exclusive().
async function deliver(peer: string, id: string, text: string, replyTo?: Reply.ReplyRef, rebuilt = false): Promise<boolean> {
  let isNewSession = false;
  try {
    const token = await authToken();
    isNewSession = (await loadSession(peer)) === null;
    const wire = Protocol.escapePhotoText(replyTo ? Reply.encodeReply(text, replyTo) : Reply.escapeReplyText(text));
    const out = await encryptFor(token, peer, wire);
    if (!isNewSession) {
      const known = (await loadContacts()).find(c => c.userId === peer)?.fingerprint;
      if (known && known !== out.fingerprint) throw new api.ApiError(409, 'Obsolete session', { code: api.IDENTITY_CHANGED });
    }
    await recordIdentity(peer, out.fingerprint);
    await saveSession(peer, out.session);
    await api.sendEnvelope(token, {
      recipientUserId: peer,
      recipientDeviceId: DEVICE_ID,
      type: out.type,
      content: out.content,
      recipientIdentityKey: out.remoteIdentityKey,
    });
    await markDelivered(peer, id, {});
    return true;
  } catch (e) {
    if (api.hasCode(e, api.IDENTITY_CHANGED)) {
      // The peer moved to a new phone. Start over with PQXDH against their new keys.
      await cancelPhotos(await selfId(), peer);
      await forgetPeerSessions(peer);
      if (!rebuilt) return deliver(peer, id, text, replyTo, true);
    }
    if (api.hasCode(e, api.TRANSFER_IN_PROGRESS)) {
      // The peer is moving to a new phone right now. Keep the message pending and retry later.
      const outbox = await Local.read<HeldText[]>(K.outbox, []);
      if (!outbox.some(o => o.id === id)) {
        await Local.write(K.outbox, [...outbox, { peer, id, text, ...(replyTo && { replyTo }) }]);
      }
      return false;
    }
    // A definite rejection of the initial handshake leaves the peer without
    // a session. Retry with a fresh bundle rather than a ratchet-only message.
    if (isNewSession && e instanceof api.ApiError && e.status >= 400 && e.status < 500) {
      await deleteSession(peer);
    }
    await markDelivered(peer, id, { failed: true });
    throw e;
  }
}

// Retries messages held back while their recipient was moving to a new phone.
async function flushOutbox(): Promise<void> {
  const outbox = await Local.read<HeldText[]>(K.outbox, []);
  for (const message of outbox) {
    // Keep all held texts on disk until their individual retry finishes. A crash
    // or a second transfer lock must not drop the rest of the queue.
    if (await deliver(message.peer, message.id, message.text, message.replyTo).catch(() => true)) {
      const current = await Local.read<HeldText[]>(K.outbox, []);
      await Local.write(K.outbox, current.filter(o => o.id !== message.id));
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
  await recoverInbox(self);
  const index = await jobs(self);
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
    const known = (await loadContacts()).find(c => c.userId === peer)?.fingerprint;
    if (!known || identity.fingerprint === known) return { session, ...identity };
    await forgetPeerSessions(peer); // never let a stale cached session change the contact pin
  }
  const bundle = await api.fetchBundle(token, peer, DEVICE_ID);
  return { bundle, ...await call('bundlePeer', { identityKey: bundle.identityKey }) };
}

type PhotoRecipient = Awaited<ReturnType<typeof photoRecipient>>;

async function advanceOutgoing(self: string, token: string, job: Outgoing, recipient?: PhotoRecipient) {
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
      if (job.phase === 'post' && job.envelope) {
        const envelope = job.envelope;
        await editJobs(self, old => ({ ...old, pendingPosts: [...old.pendingPosts.filter(p => p.transfer !== transfer), { transfer, envelope }] }));
      }
      return finishOutgoing(self, job, 'delivered');
    }
  }
  if (job.phase === 'idle') { defer(transfer, 6 * 60 * 60_000); return; }
  if (job.phase === 'upload' || job.phase === 'encrypt') {
    recipient ??= await photoRecipient(token, peer);
    if (recipient.remoteIdentityKey !== job.recipientIdentityKey) {
      await cancelPhotos(self, peer);
      await recordIdentity(peer, recipient.fingerprint);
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
    await api.sendEnvelope(token, job.envelope!);
    await photoView(peer, id, { state: 'queued', transfer, expiresAt: job.descriptor.expiresAt });
    await putOut(self, { ...job, phase: 'status', envelope: undefined });
    defer(transfer);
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

// A definite rejection is not a lost response. Retire old capabilities even
// if fetching the replacement phone's safety number now fails (e.g. offline).
async function handleRejectedPhoto(self: string, token: string, peer: string) {
  await cancelPhotos(self, peer);
  await forgetPeerSessions(peer);
  const current = await currentBundlePeer(token, peer);
  await recordIdentity(peer, current.fingerprint);
}

async function driveOutgoing(self: string, token: string, job: Outgoing, recipient?: PhotoRecipient) {
  try { await advanceOutgoing(self, token, job, recipient); }
  catch (error) {
    if (api.hasCode(error, api.IDENTITY_CHANGED)) {
      await handleRejectedPhoto(self, token, job.peer);
      throw new Error('Photo recipient changed');
    }
    defer(job.descriptor.transfer, 10_000);
    const current = (await jobs(self)).out.find(j => j.descriptor.transfer === job.descriptor.transfer);
    if (current && current.phase !== 'status' && current.phase !== 'expired') {
      const { id, transfer, expiresAt } = current.descriptor;
      await photoView(job.peer, id, { state: 'failed', transfer, expiresAt: expiresAt || undefined });
      const code = (error as { status?: number })?.status ?? 0;
      if (current.phase === 'upload' && [400, 403, 404, 409, 413, 415, 422].includes(code)) {
        await putOut(self, { ...current, phase: 'idle' });
        await Local.write(uploadKey(self, transfer), null);
      }
    }
    throw new Error('Could not send photo.');
  }
}

async function stagePhoto(self: string, peer: string, id: string, jpeg: string, previous?: Outgoing) {
  const token = await authToken();
  const identity = await photoRecipient(token, peer);
  const changed = await recordIdentity(peer, identity.fingerprint);
  if (changed || (previous && previous.recipientIdentityKey !== identity.remoteIdentityKey)) {
    throw new Error('Recipient changed. Choose the photo again.');
  }
  const transfer = Protocol.newPhotoId();
  const sealed = await Protocol.sealPhoto(jpeg, id, transfer, self, peer);
  const timestamp = previous?.timestamp ?? Date.now();
  const job: Outgoing = { peer, recipientIdentityKey: identity.remoteIdentityKey, timestamp, receiptHash: sealed.receiptHash, phase: 'upload',
    descriptor: { v: 1, kind: 'photo', id, transfer, key: sealed.key, proof: sealed.proof, expiresAt: 0 },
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
  const { peer, timestamp, descriptor: { id, transfer } } = job;
  const existing = (await getMessages(peer)).find(m => m.id === id);
  if (existing) {
    if (existing.photo?.transfer !== transfer) await photoView(peer, id, { state: 'uploading', transfer });
  } else {
    await editMessages(peer, msgs => { msgs.push({ id, isSent: true, timestamp, text: 'Photo', photo: { state: 'uploading', transfer } }); });
    await (await upsertContact(peer, { lastMessage: 'Photo', updatedAt: timestamp })).saved;
  }
}

export function sendPhoto(peer: string, jpegBase64: string): Promise<void> {
  return exclusive(async () => stagePhoto(await selfId(), peer, Protocol.newPhotoId(), jpegBase64));
}

export function retryPhoto(peer: string, id: string): Promise<void> {
  return exclusive(async () => {
    const self = await selfId();
    const old = (await jobs(self)).out.find(j => j.peer === peer && j.descriptor.id === id);
    const jpeg = await getPhotoData(peer, id);
    if (!old || !jpeg) throw new Error('Photo no longer available for retry.');
    // Check again at the user action: a real receipt wins even after the deadline.
    if (old.phase === 'status' || old.phase === 'expired') {
      await advanceOutgoing(self, await authToken(), old).catch(() => undefined);
      if (!(await jobs(self)).out.some(j => j.descriptor.transfer === old.descriptor.transfer)) return;
    }
    // stagePhoto atomically retains any unconfirmed old POST. Never rewind its session.
    await stagePhoto(self, peer, id, jpeg, old);
  });
}

async function encryptFor(token: string, peer: string, text: string) {
  const session = await loadSession(peer);
  return session ? call('encrypt', { session, text }) : call('initiate', {
    identity: await getIdentity(), bundle: await api.fetchBundle(token, peer, DEVICE_ID), text,
  });
}

type Received = {
  session: string; text: string; fingerprint: string; usedOneTimePreKeyId?: number; usedOneTimeKemPreKeyId?: number;
  secondary?: boolean; archive?: string; archived?: string[]; previousFingerprint?: string;
};

async function receive(self: string, identity: string, peer: string, content: string, initial: boolean): Promise<Received> {
  const session = await loadSession(peer);
  const known = (await loadContacts()).find(c => c.userId === peer)?.fingerprint;
  // Successful decryption authenticates a branch, not its continued ownership
  // of this account. An archived branch cannot announce a phone change.
  const decryptPinned = async (branch: string) => {
    const result = await call('decrypt', { session: branch, content });
    if (known && result.fingerprint !== known) throw new Error('Obsolete session');
    return result;
  };
  if (session) {
    try { return await decryptPinned(session); } catch { /* try other branches */ }
    const crossed = await Store.getValue(K.crossed(peer));
    if (crossed) {
      try { return { ...await decryptPinned(crossed), secondary: true }; } catch { /* not this branch */ }
    }
    const archived = await loadArchived(peer);
    for (const old of archived) {
      try {
        return { ...await decryptPinned(old),
          archived: [session, ...archived.filter(s => s !== old)].slice(0, ARCHIVED_SESSIONS) };
      } catch { /* not this branch */ }
    }
    if (!initial) throw new Error('Unrecognized envelope');
  }
  const info = await call('inspect', { content });
  if (!info.initial) throw new Error('RATCHET message without a session');
  const otk = info.oneTimePreKeyId === undefined ? null : await Store.getValue(K.otk(info.oneTimePreKeyId));
  const result = await call('respond', {
    identity,
    signedPreKey: (await Store.getValue(K.signed(info.signedPreKeyId))) ?? '',
    kemPreKey: (await Store.getValue(K.kem(info.kemPreKeyId))) ?? '',
    oneTimePreKey: otk ?? undefined,
    content,
  });
  const previous = session ? await call('sessionPeer', { session }) : null;
  if ((previous && result.fingerprint !== previous.fingerprint) || (known && known !== result.fingerprint)) {
    // A delayed INITIAL signed by an old phone is authentic, too. Only the
    // current registered identity may replace the pin. Don't consume a prekey
    // or write the receive journal for a stale/temporarily unverifiable peer.
    const current = await currentBundlePeer(await authToken(), peer);
    if (current.fingerprint !== result.fingerprint) throw new Error('Stale peer identity');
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
const journal = new Map<string, InboxRecord | null>();
const inboxKey = (self: string) => `inbox_commit_${scope(self)}`;
async function writeJournal(self: string, record: InboxRecord | null) {
  await Local.write(inboxKey(self), record);
  journal.set(self, record);
}

// Redo every step idempotently. No plaintext/control is discarded until the
// bubble, media job, contact, dedupe marker and new private state are all durable.
async function finishReceive(self: string, record: InboxRecord) {
  const { peer, result, descriptor, localId, envelopeId, timestamp, duplicate } = record;
  const changed = await recordIdentity(peer, result.fingerprint, record.username, result.previousFingerprint);
  if (!changed && result.archived) await saveArchived(peer, result.archived);
  if (result.archive) await Store.saveValue(K.crossed(peer), result.archive);
  if (result.secondary) await Store.saveValue(K.crossed(peer), result.session);
  else await saveSession(peer, result.session);
  if (result.usedOneTimePreKeyId !== undefined) await Store.deleteValue(K.otk(result.usedOneTimePreKeyId));
  if (result.usedOneTimeKemPreKeyId !== undefined) await Store.deleteValue(K.kem(result.usedOneTimeKemPreKeyId));
  const decoded = descriptor ? null : Reply.decodeReply(Protocol.unescapePhotoText(result.text));
  const text = descriptor ? 'Photo' : decoded!.text;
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
  await editMessages(peer, msgs => {
    const i = msgs.findIndex(m => m.id === localId);
    if (i < 0) msgs.push({ id: localId, isSent: false, timestamp, text, ...(replyTo && { replyTo }), ...(photo && { photo }) });
    else if (!stale && photo && msgs[i].photo?.state !== 'delivered') msgs[i] = { ...msgs[i], photo };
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
    await (await editContacts(contacts => {
      type SavedContact = Contact & { lastInboxId?: number };
      let c = contacts.find(x => x.userId === peer) as SavedContact | undefined;
      if (!c) {
        c = { userId: peer, name: record.username ?? peer.slice(0, 8), updatedAt: timestamp, lastMessage: '', unread: 0 };
        contacts.push(c);
      }
      if (record.username) c.username = record.username;
      if (c.lastInboxId !== envelopeId) { c.unread++; c.lastInboxId = envelopeId; }
      if (timestamp >= c.updatedAt || !c.lastMessage) {
        c.lastMessage = text;
        c.updatedAt = Math.max(c.updatedAt, timestamp);
      }
      return { result: undefined, changed: true };
    })).saved;
  }
  const processed = await Local.read<number[]>(K.processed, []);
  await Local.write(K.processed, [...processed.filter(i => i !== envelopeId), envelopeId].slice(-500));
  await writeJournal(self, null);
}

async function recoverInbox(self: string) {
  if (!journal.has(self)) journal.set(self, await Local.read<InboxRecord | null>(inboxKey(self), null));
  const record = journal.get(self);
  if (record) await finishReceive(self, record);
}

type Envelope = Awaited<ReturnType<typeof api.pendingEnvelopes>>[number];
async function acceptEnvelope(self: string, identity: string, e: Envelope): Promise<boolean | null> {
  const peer = e.senderUserId;
  if ((await Local.read<number[]>(K.processed, [])).includes(e.id)) return false;
  const known = await Local.read<{ peer: string; content: string }[]>(`photo_replays_${scope(self)}`, []);
  if (known.some(r => r.peer === peer && r.content === e.content)) return false;
  let result: Received;
  try { result = await receive(self, identity, peer, e.content, e.type === 'INITIAL'); }
  catch { return null; } // No authenticated result: leave it queued. Never log a crypto exception or control.
  const descriptor = Protocol.decodePhoto(result.text);
  const messages = await getMessages(peer);
  let localId = descriptor?.id ?? newId();
  // A peer controls descriptor.id, not local row or media ownership.
  if (descriptor && messages.some(m => m.id === localId && (m.isSent || !m.photo))) localId = `in-${localId}`;
  const record: InboxRecord = { peer, envelopeId: e.id, username: e.senderUsername, localId, result, descriptor,
    timestamp: Date.now(), duplicate: messages.some(m => m.id === localId), photoEnvelope: descriptor ? e.content : undefined };
  await writeJournal(self, record);
  await finishReceive(self, record);
  return true;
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
      });
      if (!saved) return;
    }
    // 'saved' is a write-ahead ACK job, not merely a file that happened to exist.
    await Photos.ackPhoto(token, d.transfer, d.proof);
    await exclusive(async () => {
      if (!(await active())) return;
      await mark('delivered'); await remove();
    });
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (validating || status === 410 || (status === 404 && Date.now() >= d.expiresAt)) {
      await exclusive(async () => {
        if (!(await active())) return;
        await mark(saved ? 'delivered' : validating ? 'failed' : 'expired'); await remove();
      });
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
  const account = await getAccount();
  if (!account) return 0;
  const self = account.userId;
  // Replay local write-ahead records even when the relay is unreachable.
  await exclusive(flushOutbox);
  const token = await authToken();
  await advertise(self, token);
  const envelopes = (await api.pendingEnvelopes(token)).sort((a, b) => a.id - b.id);
  return exclusive(async () => {
    const identity = await getIdentity();
    let received = 0;
    let ackFailed = false;
    for (const envelope of envelopes) {
      const accepted = await acceptEnvelope(self, identity, envelope);
      if (accepted === null) continue;
      if (accepted) received++;
      try { await api.acknowledge(token, envelope.id); }
      catch { ackFailed = true; } // Redelivery uses the durable processed marker.
    }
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
        if ((await jobs(self)).out.some(j => j.phase === 'commit')) throw error;
      }
    }
    for (const post of (await jobs(self)).pendingPosts) {
      if (!due(post.transfer) || !(await jobs(self)).pendingPosts.includes(post)) continue;
      try {
        await api.sendEnvelope(token, post.envelope);
        await editJobs(self, old => ({ ...old, pendingPosts: old.pendingPosts.filter(p => p.transfer !== post.transfer) }));
        nextCheck.delete(post.transfer);
      } catch (error) {
        if (api.hasCode(error, api.IDENTITY_CHANGED)) await handleRejectedPhoto(self, token, post.envelope.recipientUserId);
        else defer(post.transfer);
      }
    }
    if (ackFailed) throw new Error('Could not acknowledge all messages.');
    return received;
  });
}

let replenishing: Promise<void> | null = null;

// Key generation runs in the crypto engine and must not block chat edits or ratchet operations.
export function replenishPreKeys(): Promise<void> {
  if (replenishing) return replenishing;
  replenishing = replenish().finally(() => { replenishing = null; });
  return replenishing;
}

async function replenish(): Promise<void> {
  const token = await authToken();
  const counts = await api.keyCount(token);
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
  await saveKeys(keys.oneTimePreKeys, K.otk);
  await saveKeys(keys.oneTimeKemPreKeys, K.kem);
  await Local.write(K.counters, { ec: counters.ec + ecMissing, kem: counters.kem + kemMissing });
  await api.uploadOneTimes(token, keys.upload);
}
// --- moving the account to a new phone ---------------------------------------------------------
// New phone: generates keys and shows its public identity key as a QR code, then polls
// /account/transfer/complete. Old phone: scans the code, locks the account, fetches the last
// messages, signs the approval with its identity key and waits until the new phone took over.

const TRANSFER_QR_PREFIX = 'd5-transfer:1:';
const TRANSFER_CONTEXT = 'D5-ACCOUNT-TRANSFER-v1';
const DRAIN_ROUNDS = 3;

type PendingTransfer = { identity: string; upload: PublicKeyUpload };

/** What the new phone shows: the QR payload and a safety code to compare on both screens. */
export type TransferOffer = { qr: string; identityKey: string; safetyCode: string };

/** First four fingerprint groups: easy to compare by eye, enough to catch a wrong scan. */
const safetyCodeOf = async (identityKey: string) =>
  (await call('bundlePeer', { identityKey })).fingerprint.split(' ').slice(0, 4).join(' ');

/** Returns the new phone's identity key from a scanned QR code, or null if it isn't one of ours. */
export function parseTransferQr(data: string): string | null {
  if (!data.startsWith(TRANSFER_QR_PREFIX)) return null;
  const key = data.slice(TRANSFER_QR_PREFIX.length);
  // EncodeEC: 33 bytes (0x05 prefix) in canonical base64, i.e. 44 characters without padding.
  return /^B[A-Za-z0-9+/]{43}$/.test(key) ? key : null;
}

/** This phone's safety number. Contacts see the same number for us, e.g. after a phone switch. */
export async function getOwnSafetyNumber(): Promise<string> {
  return call('ownFingerprint', { identity: await getIdentity() });
}

/** Old phone: validates a scanned key and computes the safety code to compare with the new phone. */
export async function describeTransferKey(identityKey: string): Promise<{ safetyCode: string }> {
  return { safetyCode: await safetyCodeOf(identityKey) };
}

/** New phone: creates (or resumes) the keys it will take the account over with. */
export async function startReceivingTransfer(): Promise<TransferOffer> {
  if (await getAccount()) throw new Error('This phone already has an account.');
  let pending = await Local.read<PendingTransfer | null>(K.pendingTransfer, null);
  if (!pending) {
    const keys = await createKeys();
    pending = { identity: keys.identity, upload: keys.upload };
    await Local.write(K.pendingTransfer, pending);
  }
  const identityKey = pending.upload.identityKey;
  return { qr: TRANSFER_QR_PREFIX + identityKey, identityKey, safetyCode: await safetyCodeOf(identityKey) };
}

/** New phone: takes over the account once the old phone approved it; null while still waiting. */
export async function completeReceivingTransfer(): Promise<Account | null> {
  const pending = await Local.read<PendingTransfer | null>(K.pendingTransfer, null);
  if (!pending) throw new Error('No transfer in progress.');
  let moved: { userId: string; username: string };
  try {
    moved = await api.completeTransfer(pending.upload);
  } catch (e) {
    if (e instanceof api.ApiError && e.status === 404) return null;
    throw e;
  }
  const account = { userId: moved.userId, username: moved.username };
  await Store.saveValue(K.account, JSON.stringify(account));
  await Local.write(K.pendingTransfer, null);
  identityCache = pending.identity;
  accountCache = account;
  tokenCache = null;
  notify();
  return account;
}

/** New phone: gives up waiting. The generated keys are simply replaced by the next attempt. */
export async function cancelReceivingTransfer(): Promise<void> {
  await Local.write(K.pendingTransfer, null);
}

export type TransferStep = 'locking' | 'fetching' | 'approving';

/**
 * Old phone: locks the account, fetches every waiting message and approves `newIdentityKey`.
 * Returns when the approval expires; the new phone has to complete before then.
 * On any failure the transfer is cancelled and the account unlocked again.
 */
export async function approveTransfer(
  newIdentityKey: string,
  onStep: (step: TransferStep) => void = () => {},
): Promise<{ expiresAt: number }> {
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  onStep('locking');
  const token = await authToken();
  const challenge = await api.transferChallenge(token);
  try {
    onStep('fetching');
    await drainInbox(token);
    onStep('approving');
    const payload = [TRANSFER_CONTEXT, account.userId, challenge.transferId, challenge.nonce, newIdentityKey].join('\n');
    const signature = await call('signTransfer', { identity: await getIdentity(), payload });
    await api.approveTransfer(token, { transferId: challenge.transferId, newIdentityKey, signature });
  } catch (e) {
    await api.cancelTransfer(token).catch(() => undefined);
    throw e;
  }
  return { expiresAt: challenge.expiresAt };
}

// The server only approves with an empty queue. Messages that still can't be decrypted after a
// few rounds never will be (the next phone can't either), so they are acknowledged and dropped.
async function drainInbox(token: string) {
  for (let round = 1; ; round++) {
    // Sending is locked now; failures here only concern our own outgoing photos.
    await pollMessages().catch((e: unknown) => console.warn('Polling before the transfer failed', e));
    const left = await api.pendingEnvelopes(token);
    if (left.length === 0) return;
    if (round >= DRAIN_ROUNDS) {
      for (const envelope of left) await api.acknowledge(token, envelope.id);
      return;
    }
  }
}

/** Old phone: aborts an approved transfer that the new phone hasn't completed yet. */
export async function cancelTransfer(): Promise<void> {
  await api.cancelTransfer(await authToken());
}

/**
 * Old phone, after approving: 'moved' once the new phone took over (our keys stop working),
 * 'expired' if it never did (nothing changed), otherwise 'waiting'.
 */
export async function transferState(expiresAt: number): Promise<'waiting' | 'moved' | 'expired'> {
  try {
    await api.accountStatus(await authToken());
  } catch (e) {
    // The server rejects our signature once it holds the new phone's identity key.
    if (e instanceof api.ApiError && (e.status === 400 || e.status === 401)) return 'moved';
    throw e;
  }
  return Date.now() > expiresAt ? 'expired' : 'waiting';
}

/** Old phone, after the move: deletes the account, its keys, sessions, chats and contacts. */
export async function forgetMovedAccount(): Promise<void> {
  // Without an account, polling stops before touching any of the data deleted below.
  await Store.deleteValue(K.account);
  accountCache = null;
  tokenCache = null;
  notify();
  await exclusive(async () => {
    const contacts = await loadContacts().catch((): Contact[] => []);
    const counters = await Local.read<Counters>(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET })
      .catch(() => ({ ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET }));
    const secrets = [K.identity, K.signed(1), K.kem(1)];
    for (let id = 2; id < counters.ec; id++) secrets.push(K.otk(id));
    for (let id = 2; id < counters.kem; id++) secrets.push(K.kem(id));
    for (const { userId } of contacts) {
      secrets.push(K.session(userId), K.crossed(userId));
      for (let i = 0; i < ARCHIVED_SESSIONS; i++) secrets.push(K.archived(userId, i));
    }
    for (const key of secrets) await Store.deleteValue(key);
    await Local.wipe();
    identityCache = null;
    sessionCache.clear();
  });
  notify();
}
