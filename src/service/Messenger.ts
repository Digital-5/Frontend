import {
  createAuthToken,
  decrypt,
  deserializeIdentity,
  deserializeKemPreKey,
  deserializeMessage,
  deserializeOneTimePreKey,
  deserializeSession,
  deserializeSignedPreKey,
  encrypt,
  fingerprint,
  generateIdentity,
  generateLastResortKemPreKey,
  generateOneTimeKemPreKeys,
  generateOneTimePreKeys,
  generateSignedPreKey,
  isInitialMessage,
  messageType,
  pqxdhInitiate,
  pqxdhRespond,
  serializeIdentity,
  serializeKemPreKey,
  serializeMessage,
  serializeOneTimePreKey,
  serializeSession,
  serializeSignedPreKey,
  toPublicUpload,
} from 'signal-protocol-react-lib';
import type { Identity, Session } from 'signal-protocol-react-lib';
import * as api from './api';
import { DEVICE_ID } from './config';
import * as Store from './StoreKeys';

const ONE_TIME_TARGET = 10;
// Refill to ONE_TIME_TARGET once the server-side pool drops below this.
const ONE_TIME_LOW_WATERMARK = 5;
const TOKEN_TTL_SECONDS = 3600;

export type Account = { userId: string; username: string };

export type Contact = {
  userId: string;
  name: string;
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
  failed?: boolean;
};

type Counters = { ec: number; kem: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// SecureStore key names (only [A-Za-z0-9._-] allowed).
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
  chat: (peer: string) => `chat_${peer}`,
};

async function loadJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await Store.getValue(key);
  return raw === null ? fallback : (JSON.parse(raw) as T);
}
const saveJson = (key: string, value: unknown) => Store.saveValue(key, JSON.stringify(value));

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
const notify = () => listeners.forEach((l) => l());

let identityCache: Identity | null = null;
let accountCache: Account | null = null;

async function getIdentity(): Promise<Identity> {
  if (!identityCache) {
    const raw = await Store.getValue(K.identity);
    if (!raw) throw new Error('No identity stored');
    identityCache = deserializeIdentity(raw);
  }
  return identityCache;
}

async function authToken(): Promise<string> {
  const account = await getAccount();
  if (!account) throw new Error('Not registered');
  return createAuthToken(await getIdentity(), account.userId, undefined, TOKEN_TTL_SECONDS);
}

export async function getAccount(): Promise<Account | null> {
  if (!accountCache) accountCache = await loadJson<Account | null>(K.account, null);
  return accountCache;
}

// Generates all key material, saves it locally, and only then registers the public half.
export async function register(username: string): Promise<Account> {
  const identity = generateIdentity();
  const spk = generateSignedPreKey(identity, 1);
  const lastResort = await generateLastResortKemPreKey(identity, 1);
  const otks = generateOneTimePreKeys(2, ONE_TIME_TARGET);
  const kemOtks = await generateOneTimeKemPreKeys(identity, 2, ONE_TIME_TARGET);

  await Store.saveValue(K.identity, serializeIdentity(identity));
  await Store.saveValue(K.signed(spk.id), serializeSignedPreKey(spk));
  await Store.saveValue(K.kem(lastResort.id), serializeKemPreKey(lastResort));
  for (const k of otks) await Store.saveValue(K.otk(k.id), serializeOneTimePreKey(k));
  for (const k of kemOtks) await Store.saveValue(K.kem(k.id), serializeKemPreKey(k));
  await saveJson(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET } satisfies Counters);

  const userId = await api.register(username, toPublicUpload(identity, spk, lastResort, otks, kemOtks));
  const account = { userId, username };
  await saveJson(K.account, account);
  identityCache = identity;
  accountCache = account;
  return account;
}

export async function getContacts(): Promise<Contact[]> {
  const contacts = await loadJson<Contact[]>(K.contacts, []);
  return contacts.sort((a, b) => b.updatedAt - a.updatedAt);
}

export const getMessages = (peer: string) => loadJson<ChatMessage[]>(K.chat(peer), []);

export async function markRead(peer: string) {
  await exclusive(async () => {
    const contacts = await loadJson<Contact[]>(K.contacts, []);
    const c = contacts.find((x) => x.userId === peer);
    if (c && c.unread > 0) {
      c.unread = 0;
      await saveJson(K.contacts, contacts);
      notify();
    }
  });
}

async function upsertContact(peer: string, patch: Partial<Contact>) {
  const contacts = await loadJson<Contact[]>(K.contacts, []);
  let c = contacts.find((x) => x.userId === peer);
  if (!c) {
    c = { userId: peer, name: peer.slice(0, 8), lastMessage: '', updatedAt: Date.now(), unread: 0 };
    contacts.push(c);
  }
  Object.assign(c, patch);
  await saveJson(K.contacts, contacts);
}

export async function addContact(userId: string, name: string) {
  await exclusive(() => upsertContact(userId.trim(), { name: name.trim() || userId.slice(0, 8) }));
  notify();
}

async function appendMessage(peer: string, message: ChatMessage) {
  const messages = await getMessages(peer);
  messages.push(message);
  await saveJson(K.chat(peer), messages);
}

async function loadSession(peer: string): Promise<Session | null> {
  const raw = await Store.getValue(K.session(peer));
  return raw ? deserializeSession(raw) : null;
}

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

// Sends a text. The first message to a peer runs the PQXDH handshake against its prekey bundle.
export function sendText(peer: string, text: string): Promise<void> {
  return exclusive(async () => {
    const token = await authToken();
    const identity = await getIdentity();
    const plaintext = encoder.encode(text);

    let session = await loadSession(peer);
    let message;
    if (!session) {
      const bundle = await api.fetchBundle(token, peer, DEVICE_ID);
      const started = await pqxdhInitiate(identity, bundle, plaintext);
      session = started.session;
      message = started.initialMessage;
    } else {
      const result = await encrypt(session, plaintext);
      session = result.session;
      message = result.message;
    }

    // Persist the advanced ratchet before anything leaves the device.
    await Store.saveValue(K.session(peer), serializeSession(session));
    await upsertContact(peer, { fingerprint: fingerprint(session.remoteIdentityKey) });

    const entry: ChatMessage = { id: newId(), text, isSent: true, timestamp: Date.now() };
    try {
      await api.sendEnvelope(token, {
        recipientUserId: peer,
        recipientDeviceId: DEVICE_ID,
        type: messageType(message),
        content: serializeMessage(message),
      });
    } catch (e) {
      entry.failed = true;
      await appendMessage(peer, entry);
      await upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });
      notify();
      throw e;
    }
    await appendMessage(peer, entry);
    await upsertContact(peer, { lastMessage: text, updatedAt: entry.timestamp });
    notify();
  });
}

// Fetches queued envelopes, decrypts them, stores plaintext and acknowledges each one.
export function pollMessages(): Promise<number> {
  return exclusive(async () => {
    const account = await getAccount();
    if (!account) return 0;
    const token = await authToken();
    const identity = await getIdentity();
    const envelopes = (await api.pendingEnvelopes(token)).sort((a, b) => a.id - b.id);
    let processed = await loadJson<number[]>(K.processed, []);
    let received = 0;

    for (const envelope of envelopes) {
      // Already handled but the ack was lost: just acknowledge again.
      if (!processed.includes(envelope.id)) {
        try {
          const message = deserializeMessage(envelope.content);
          const peer = envelope.senderUserId;
          let session = await loadSession(peer);
          let plaintext: Uint8Array;

          if (session) {
            const result = await decrypt(session, message);
            session = result.session;
            plaintext = result.plaintext;
          } else if (isInitialMessage(message)) {
            const spk = deserializeSignedPreKey((await Store.getValue(K.signed(message.signedPreKeyId))) ?? '');
            const kem = deserializeKemPreKey((await Store.getValue(K.kem(message.kemPreKeyId))) ?? '');
            const otkRaw =
              message.oneTimePreKeyId === undefined ? null : await Store.getValue(K.otk(message.oneTimePreKeyId));
            const result = await pqxdhRespond(
              identity,
              { signedPreKey: spk, kemPreKey: kem, oneTimePreKey: otkRaw ? deserializeOneTimePreKey(otkRaw) : undefined },
              message,
            );
            session = result.session;
            plaintext = result.plaintext;
            await Store.saveValue(K.session(peer), serializeSession(session));
            // Only now are the consumed one-time private keys safe to delete.
            if (result.usedOneTimePreKeyId !== undefined) await Store.deleteValue(K.otk(result.usedOneTimePreKeyId));
            if (result.usedOneTimeKemPreKeyId !== undefined) await Store.deleteValue(K.kem(result.usedOneTimeKemPreKeyId));
          } else {
            throw new Error('RATCHET message without a session');
          }

          await Store.saveValue(K.session(peer), serializeSession(session));
          const text = decoder.decode(plaintext);
          await appendMessage(peer, { id: newId(), text, isSent: false, timestamp: Date.now() });
          const contacts = await loadJson<Contact[]>(K.contacts, []);
          const existing = contacts.find((c) => c.userId === peer);
          await upsertContact(peer, {
            lastMessage: text,
            updatedAt: Date.now(),
            unread: (existing?.unread ?? 0) + 1,
            fingerprint: fingerprint(session.remoteIdentityKey),
          });
          received++;
        } catch (e) {
          // Undecryptable envelope: keep it queued so nothing is lost silently, but don't block the rest.
          console.warn(`Envelope ${envelope.id} could not be processed`, e);
          continue;
        }
        processed = [...processed, envelope.id].slice(-500);
        await saveJson(K.processed, processed);
      }
      await api.acknowledge(token, envelope.id);
    }

    if (received > 0) notify();
    return received;
  });
}

// Tops up one-time prekeys when the server pool runs low.
export function replenishPreKeys(): Promise<void> {
  return exclusive(async () => {
    const token = await authToken();
    const identity = await getIdentity();
    const counts = await api.keyCount(token);
    const ecMissing = counts.oneTimePreKeys < ONE_TIME_LOW_WATERMARK
      ? Math.min(ONE_TIME_TARGET - counts.oneTimePreKeys, 100)
      : 0;
    const kemMissing = counts.oneTimeKemPreKeys < ONE_TIME_LOW_WATERMARK
      ? Math.min(ONE_TIME_TARGET - counts.oneTimeKemPreKeys, 100)
      : 0;
    if (ecMissing <= 0 && kemMissing <= 0) return;

    const counters = await loadJson<Counters>(K.counters, { ec: 2 + ONE_TIME_TARGET, kem: 2 + ONE_TIME_TARGET });
    const otks = generateOneTimePreKeys(counters.ec, ecMissing);
    const kemOtks = await generateOneTimeKemPreKeys(identity, counters.kem, kemMissing);
    for (const k of otks) await Store.saveValue(K.otk(k.id), serializeOneTimePreKey(k));
    for (const k of kemOtks) await Store.saveValue(K.kem(k.id), serializeKemPreKey(k));
    await saveJson(K.counters, { ec: counters.ec + ecMissing, kem: counters.kem + kemMissing });
    // The full upload helper supplies the wire-format encodings for the one-time entries.
    const spk = deserializeSignedPreKey((await Store.getValue(K.signed(1))) ?? '');
    const lastResort = deserializeKemPreKey((await Store.getValue(K.kem(1))) ?? '');
    const upload = toPublicUpload(identity, spk, lastResort, otks, kemOtks);
    await api.uploadOneTimes(token, {
      oneTimePreKeys: upload.oneTimePreKeys,
      oneTimeKemPreKeys: upload.oneTimeKemPreKeys,
    });
  });
}
