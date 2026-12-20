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

export type Account = { userId: string; username: string };

export type Contact = {
  userId: string;
  name: string;
  username?: string;
  fingerprint?: string;
  lastMessage: string;
  updatedAt: number;
  unread: number;
};

export type ChatMessage = {
  id: string;
  text: string;
  isSent: boolean;
  timestamp: number;
  senderId?: string;
  senderName?: string;
  pending?: boolean;
  failed?: boolean;
};

export type IncomingFrameHandler = (
  _senderUserId: string,
  _senderUsername: string | null | undefined,
  _rawText: string,
) => Promise<boolean>;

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
  session2: (peer: string) => `session2_${peer}`,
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
const session2Cache = new Map<string, string | null>();
let incomingFrameHandler: IncomingFrameHandler | null = null;

export function registerFrameHandler(handler: IncomingFrameHandler | null) {
  incomingFrameHandler = handler;
}

export function notifyChange() {
  notify();
}

export async function getAuthToken(): Promise<string> {
  return authToken();
}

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

async function loadSecondarySession(peer: string): Promise<string | null> {
  if (!session2Cache.has(peer)) session2Cache.set(peer, await Store.getValue(K.session2(peer)));
  return session2Cache.get(peer) ?? null;
}

async function saveSecondarySession(peer: string, session: string | null) {
  session2Cache.set(peer, session);
  if (session === null) await Store.deleteValue(K.session2(peer));
  else await Store.saveValue(K.session2(peer), session);
}

/**
 * Encrypts and delivers a raw payload string to a single peer over the
 * pairwise PQXDH + Double Ratchet session without adding a DM chat bubble.
 * Used by GroupService for group messages, invites, and profile-key shares.
 */
export async function sendRawPayload(peer: string, text: string): Promise<string> {
  return exclusive(async () => {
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
      await saveSession(peer, session);
      await api.sendEnvelope(token, {
        recipientUserId: peer,
        recipientDeviceId: DEVICE_ID,
        type: out.type,
        content: out.content,
      });
      return out.fingerprint;
    } catch (e) {
      if (isNewSession && e instanceof api.ApiError && e.status >= 400 && e.status < 500) {
        await deleteSession(peer);
      }
      throw e;
    }
  });
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Shows the message immediately, then encrypts and sends it in the background.
// The first message to a peer runs the PQXDH handshake against its prekey bundle.
export async function sendText(peer: string, text: string): Promise<void> {
  const entry: ChatMessage = { id: newId(), text, isSent: true, timestamp: Date.now(), pending: true };
  const update = (patch: Partial<ChatMessage>) => editMessages(peer, (messages) => {
    const i = messages.findIndex((m) => m.id === entry.id);
    if (i >= 0) messages[i] = { ...messages[i], pending: undefined, ...patch };
  });
  void editMessages(peer, (messages) => { messages.push(entry); });
  void upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });

  return exclusive(async () => {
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
      });
      await update({});
      await upsertContact(peer, { fingerprint: out.fingerprint });
    } catch (e) {
      // A definite rejection of the initial handshake leaves the peer without
      // a session. Retry with a fresh bundle rather than a ratchet-only message.
      if (isNewSession && e instanceof api.ApiError && e.status >= 400 && e.status < 500) {
        await deleteSession(peer);
      }
      await update({ failed: true });
      throw e;
    }
  });
}

type Received = { session: string; text: string; fingerprint: string };

async function receive(identity: string, peer: string, content: string): Promise<Received> {
  const primary = await loadSession(peer);
  if (primary) {
    try {
      const result = await call('decrypt', { session: primary, content });
      await saveSession(peer, result.session);
      return result;
    } catch {
      // Fall through to secondary session or crossed-INITIAL handshake
    }
  }

  const secondary = await loadSecondarySession(peer);
  if (secondary) {
    try {
      const result = await call('decrypt', { session: secondary, content });
      await saveSecondarySession(peer, result.session);
      return result;
    } catch {
      // Fall through to INITIAL check
    }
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

  if (!primary) {
    await saveSession(peer, result.session);
  } else if (result.ourInitiationPreferred) {
    // Crossed INITIAL: our initiated session stays primary; retain responder session as secondary.
    await saveSecondarySession(peer, result.session);
  } else {
    // Crossed INITIAL: peer's initiated session wins; demote our old session to secondary.
    await saveSecondarySession(peer, primary);
    await saveSession(peer, result.session);
  }

  // Only now are the consumed one-time private keys safe to delete.
  if (result.usedOneTimePreKeyId !== undefined) await Store.deleteValue(K.otk(result.usedOneTimePreKeyId));
  if (result.usedOneTimeKemPreKeyId !== undefined) await Store.deleteValue(K.kem(result.usedOneTimeKemPreKeyId));
  return result;
}

// Fetches queued envelopes, decrypts them, stores plaintext and acknowledges each one.
export async function pollMessages(): Promise<number> {
  const account = await getAccount();
  if (!account) return 0;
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
        const handledAsFrame = incomingFrameHandler
          ? await incomingFrameHandler(peer, envelope.senderUsername, result.text)
          : false;
        const now = Date.now();
        // Everything must be on disk before the server copy is deleted.
        if (handledAsFrame) {
          await Local.write(K.processed, [...processed, envelope.id].slice(-500));
        } else {
          await Promise.all([
            editMessages(peer, (messages) => {
              messages.push({ id: newId(), text: result.text, isSent: false, timestamp: now });
            }),
            upsertContact(peer, {
              ...(envelope.senderUsername ? { username: envelope.senderUsername } : {}),
              lastMessage: result.text,
              updatedAt: now,
              fingerprint: result.fingerprint,
            }, true).then(({ saved }) => saved),
            Local.write(K.processed, [...processed, envelope.id].slice(-500)),
          ]);
        }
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
