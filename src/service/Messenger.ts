import { call } from '../crypto/engine';
import type { StoredKey } from '../crypto/core';
import * as api from './api';
import { DEVICE_ID } from './config';
import * as Local from './LocalStore';
import * as Store from './StoreKeys';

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
  pending?: boolean;
  failed?: boolean;
  /** System notice instead of a chat message. */
  kind?: 'identity-changed';
  /** For identity-changed notices: the contact's new safety number. */
  fingerprint?: string;
};

// Messages held back while the recipient moves to a new phone; retried on every poll.
type Outgoing = { peer: string; id: string; text: string };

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
  archived: (peer: string, i: number) => `sessionold_${peer}_${i}`,
  outbox: 'outbox',
  profile: 'profile',
  chat: (peer: string) => `chat_${peer}`,
};

// Serialises all operations touching ratchet state (spec: one operation per session at a time).
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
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

// Generates all key material, saves it locally, and only then registers the public half.
export async function register(username: string): Promise<Account> {
  const keys = await call('register', { oneTimeCount: ONE_TIME_TARGET });

  await Store.saveValue(K.identity, keys.identity);
  await Store.saveValue(K.signed(keys.signedPreKey.id), keys.signedPreKey.value);
  await Store.saveValue(K.kem(keys.lastResort.id), keys.lastResort.value);
  await saveKeys(keys.oneTimePreKeys, K.otk);
  await saveKeys(keys.oneTimeKemPreKeys, K.kem);
  await Local.write(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET } satisfies Counters);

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

export async function getMessages(peer: string): Promise<ChatMessage[]> {
  return [...await Local.read<ChatMessage[]>(K.chat(peer), [])];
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
  await Local.read<ChatMessage[]>(K.chat(peer), []);
  const next = [...(Local.peek<ChatMessage[]>(K.chat(peer)) ?? [])];
  edit(next);
  const saved = Local.write(K.chat(peer), next);
  notify();
  return saved;
}

async function loadSession(peer: string): Promise<string | null> {
  if (!sessionCache.has(peer)) sessionCache.set(peer, await Store.getValue(K.session(peer)));
  return sessionCache.get(peer) ?? null;
}

async function saveSession(peer: string, session: string) {
  sessionCache.set(peer, session);
  await Store.saveValue(K.session(peer), session);
}

async function deleteSession(peer: string) {
  sessionCache.set(peer, null);
  await Store.deleteValue(K.session(peer));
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

// Makes `session` current and keeps the previous one, newest first, for late messages on it.
async function replaceSession(peer: string, session: string) {
  const previous = await loadSession(peer);
  if (previous) await saveArchived(peer, [previous, ...await loadArchived(peer)].slice(0, ARCHIVED_SESSIONS));
  await saveSession(peer, session);
}

// Records the peer's safety number. If it changed, they moved to a new phone: show a notice
// and drop sessions with their old key, which can never decrypt anything again.
async function recordIdentity(peer: string, fingerprint: string) {
  await loadContacts();
  const known = (Local.peek<Contact[]>(K.contacts) ?? []).find((c) => c.userId === peer)?.fingerprint;
  if (known === fingerprint) return;
  if (known) {
    const now = Date.now();
    await saveArchived(peer, []);
    await editMessages(peer, (messages) => {
      messages.push({ id: newId(), kind: 'identity-changed', text: '', isSent: false, timestamp: now, fingerprint });
    });
    await upsertContact(peer, { fingerprint, identityChangedAt: now });
  } else {
    await upsertContact(peer, { fingerprint });
  }
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Shows the message immediately, then encrypts and sends it in the background.
// The first message to a peer runs the PQXDH handshake against its prekey bundle.
export async function sendText(peer: string, text: string): Promise<void> {
  const entry: ChatMessage = { id: newId(), text, isSent: true, timestamp: Date.now(), pending: true };
  void editMessages(peer, (messages) => { messages.push(entry); });
  void upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });

  return exclusive(() => deliver(peer, entry.id, text));
}

function markDelivered(peer: string, id: string, patch: Partial<ChatMessage>) {
  return editMessages(peer, (messages) => {
    const i = messages.findIndex((m) => m.id === id);
    if (i >= 0) messages[i] = { ...messages[i], pending: undefined, ...patch };
  });
}

// Encrypts and sends one message. Must run inside exclusive().
async function deliver(peer: string, id: string, text: string, rebuilt = false): Promise<void> {
  let isNewSession = false;
  try {
    const token = await authToken();
    let session = await loadSession(peer);
    isNewSession = session === null;
    const out = session
      ? await call('encrypt', { session, text })
      : await call('initiate', {
        identity: await getIdentity(),
        bundle: await api.fetchBundle(token, peer, DEVICE_ID),
        text,
      });
    session = out.session;
    // Persist the advanced ratchet before anything leaves the device.
    await saveSession(peer, session);
    await api.sendEnvelope(token, {
      recipientUserId: peer,
      recipientDeviceId: DEVICE_ID,
      type: out.type,
      content: out.content,
      recipientIdentityKey: out.remoteIdentityKey,
    });
    await markDelivered(peer, id, {});
    await recordIdentity(peer, out.fingerprint);
  } catch (e) {
    if (!rebuilt && api.hasCode(e, api.IDENTITY_CHANGED)) {
      // The peer moved to a new phone. Start over with PQXDH against their new keys.
      await deleteSession(peer);
      await saveArchived(peer, []);
      return deliver(peer, id, text, true);
    }
    if (api.hasCode(e, api.TRANSFER_IN_PROGRESS)) {
      // The peer is moving to a new phone right now. Keep the message pending and retry later.
      await Local.read<Outgoing[]>(K.outbox, []);
      const outbox = Local.peek<Outgoing[]>(K.outbox) ?? [];
      if (!outbox.some((o) => o.id === id)) await Local.write(K.outbox, [...outbox, { peer, id, text }]);
      return;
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
  const outbox = await Local.read<Outgoing[]>(K.outbox, []);
  if (outbox.length === 0) return;
  await Local.write(K.outbox, []);
  for (const message of outbox) {
    // Failures are already shown on the message; one bad message must not stop the rest.
    await exclusive(() => deliver(message.peer, message.id, message.text)).catch((e: unknown) => {
      console.warn('Retrying a held-back message failed', e);
    });
  }
}

type Received = { session: string; text: string; fingerprint: string };

async function receive(identity: string, peer: string, content: string): Promise<Received> {
  const info = await call('inspect', { content });
  if (info.initial) {
    // A new handshake always wins over an existing session: the peer either moved to a new
    // phone or started a session at the same moment we did (the old one is archived).
    const otk = info.oneTimePreKeyId === undefined ? null : await Store.getValue(K.otk(info.oneTimePreKeyId));
    const result = await call('respond', {
      identity,
      signedPreKey: (await Store.getValue(K.signed(info.signedPreKeyId))) ?? '',
      kemPreKey: (await Store.getValue(K.kem(info.kemPreKeyId))) ?? '',
      oneTimePreKey: otk ?? undefined,
      content,
    });
    await replaceSession(peer, result.session);
    // Only now are the consumed one-time private keys safe to delete.
    if (result.usedOneTimePreKeyId !== undefined) await Store.deleteValue(K.otk(result.usedOneTimePreKeyId));
    if (result.usedOneTimeKemPreKeyId !== undefined) await Store.deleteValue(K.kem(result.usedOneTimeKemPreKeyId));
    return result;
  }

  const current = await loadSession(peer);
  const archived = await loadArchived(peer);
  const candidates = current ? [current, ...archived] : archived;
  if (candidates.length === 0) throw new Error('RATCHET message without a session');
  let failure: unknown;
  for (const session of candidates) {
    let result: Received;
    try {
      result = await call('decrypt', { session, content });
    } catch (e) {
      failure = e;
      continue;
    }
    if (session !== current) {
      // The peer is still on an older session: make it current again so both sides converge.
      const others = candidates.filter((other) => other !== session);
      await saveArchived(peer, others.slice(0, ARCHIVED_SESSIONS));
    }
    await saveSession(peer, result.session);
    return result;
  }
  throw failure;
}

// Fetches queued envelopes, decrypts them, stores plaintext and acknowledges each one.
export async function pollMessages(): Promise<number> {
  const account = await getAccount();
  if (!account) return 0;
  await flushOutbox();
  const token = await authToken();
  const envelopes = (await api.pendingEnvelopes(token)).sort((a, b) => a.id - b.id);
  if (envelopes.length === 0) return 0;
  return exclusive(async () => {
    const identity = await getIdentity();
    let received = 0;

    for (const envelope of envelopes) {
      await Local.read<number[]>(K.processed, []);
      const processed = Local.peek<number[]>(K.processed) ?? [];
      // Already handled but the ack was lost: just acknowledge again.
      if (!processed.includes(envelope.id)) {
        const peer = envelope.senderUserId;
        let result: Received;
        try {
          result = await receive(identity, peer, envelope.content);
        } catch (e) {
          // Undecryptable envelope: keep it queued so nothing is lost silently, but don't block the rest.
          console.warn(`Envelope ${envelope.id} could not be processed`, e);
          continue;
        }
        // A changed safety number is shown before the message that revealed it.
        await recordIdentity(peer, result.fingerprint);
        const now = Date.now();
        // Everything must be on disk before the server copy is deleted.
        await Promise.all([
          editMessages(peer, (messages) => {
            messages.push({ id: newId(), text: result.text, isSent: false, timestamp: now });
          }),
          upsertContact(peer, {
            ...(envelope.senderUsername ? { username: envelope.senderUsername } : {}),
            lastMessage: result.text,
            updatedAt: now,
          }, true).then(({ saved }) => saved),
          Local.write(K.processed, [...processed, envelope.id].slice(-500)),
        ]);
        received++;
      }
      await api.acknowledge(token, envelope.id);
    }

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
