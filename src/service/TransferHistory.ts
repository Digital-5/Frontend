import { committed, readMedia, updateFile, writeMedia } from './ChatFiles';
import * as Local from './LocalStore';
import type { ChatMessage, Contact } from './Messenger';
import { mediaKey, pack, scope, unpack } from './PhotoJobs';
import { checkPhotoJpeg, MAX_JPEG } from './PhotoJpeg';
import { MAX_PHOTO_CAPTION_LENGTH } from './PhotoProtocol';
import * as Store from './StoreKeys';

type Row = Pick<ChatMessage, 'id' | 'wireId' | 'text' | 'timestamp' | 'isSent' | 'replyTo' | 'textOutcome' | 'cancelled' | 'caption'> & { jpeg?: string };
type StoredContact = Contact & { sessionOnly?: true };
type Chat = Pick<StoredContact, 'userId' | 'name' | 'username' | 'updatedAt' | 'sessionOnly' |
  'fingerprint' | 'rejectedFingerprint' | 'trustRequired'> & { messages: Row[] };
type Snapshot = { version: 1; userId: string; chats: Chat[] };

const MAX_BYTES = 8 * 1024 * 1024;
const STAGED_OWNER = 'transfer_history_owner';
const chatKey = (peer: string) => `chat_${peer}`;
const contacts = () => Local.read<StoredContact[]>('contacts', []);

function checkSize(size: number) {
  if (size > MAX_BYTES) throw new Error('Chat history exceeds the 8 MiB transfer limit.');
}

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid chat history.');
}

function checkId(id: string) {
  check(typeof id === 'string');
  scope(id);
}

// Contacts and chats are not namespaced. Run in Messenger's queue, before
// account publication; cancellation must wipe the unsigned device's vault.
async function checkAccount(userId: string, staging = false) {
  checkId(userId);
  const account = await Store.getValue('account');
  if (await Store.getValue('account_erasure') !== null || (account === null ? !staging : JSON.parse(account)?.userId !== userId)) {
    throw new Error('Chat history does not belong to the active account.');
  }
  if (account === null) {
    const owner = await Local.read<string | null>(STAGED_OWNER, null);
    if (owner === null && !(await contacts()).length) await Local.write(STAGED_OWNER, userId);
    else if (owner !== userId) throw new Error('Chat history belongs to another account.');
  }
}

function fields(value: unknown, allowed: string[]) {
  check(value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)));
}

const timestamp = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8_640_000_000_000_000;

function validate(value: unknown, userId: string): asserts value is Snapshot {
  const snapshot = value as Snapshot;
  fields(snapshot, ['version', 'userId', 'chats']);
  check(snapshot.version === 1 && snapshot.userId === userId && Array.isArray(snapshot.chats));
  const peers = new Set<string>();
  for (const chat of snapshot.chats) {
    fields(chat, ['userId', 'name', 'username', 'updatedAt', 'sessionOnly', 'fingerprint', 'rejectedFingerprint', 'trustRequired', 'messages']);
    checkId(chat.userId);
    check(!peers.has(chat.userId) && timestamp(chat.updatedAt) && Array.isArray(chat.messages));
    peers.add(chat.userId);
    check(chat.trustRequired === undefined || typeof chat.trustRequired === 'boolean');
    for (const pin of [chat.fingerprint, chat.rejectedFingerprint]) {
      check(pin === undefined || (typeof pin === 'string' && pin.trim() && pin.length <= 128));
    }
    check(!chat.rejectedFingerprint || chat.trustRequired);
    if (chat.sessionOnly !== undefined) {
      check(chat.sessionOnly === true && !chat.messages.length && chat.name === '' && !chat.username);
    } else {
      check(typeof chat.name === 'string' && chat.name.trim() && chat.name.length <= 60);
    }
    check(chat.username === undefined || (typeof chat.username === 'string' && chat.username.length <= 60));
    const ids = new Set<string>();
    for (const row of chat.messages) {
      fields(row, ['id', 'wireId', 'text', 'timestamp', 'isSent', 'replyTo', 'textOutcome', 'cancelled', 'jpeg', 'caption']);
      checkId(row.id);
      check(row.wireId === undefined || (typeof row.wireId === 'string' && row.wireId.length > 0 && row.wireId.length <= 128));
      check(!ids.has(row.id) && timestamp(row.timestamp) && typeof row.text === 'string' && typeof row.isSent === 'boolean');
      ids.add(row.id);
      check(row.cancelled === undefined || (row.cancelled === true && row.isSent && row.textOutcome === undefined));
      check(row.textOutcome === undefined || (row.isSent && (row.textOutcome === 'not sent' || row.textOutcome === 'delivery uncertain')));
      check(row.caption === undefined || (row.jpeg !== undefined && typeof row.caption === 'string' &&
        row.caption.length > 0 && row.caption.length <= MAX_PHOTO_CAPTION_LENGTH && row.caption === row.caption.trim()));
      if (row.replyTo !== undefined) {
        fields(row.replyTo, ['id', 'owner', 'author', 'snippet']);
        const { id, owner, author, snippet } = row.replyTo;
        check((id === undefined || typeof id === 'string') &&
          (owner === undefined || owner === 'self' || owner === 'peer') &&
          typeof author === 'string' && author.length <= 60 &&
          typeof snippet === 'string' && snippet.length <= 140);
      }
      if (row.jpeg !== undefined) {
        check(!row.cancelled && !row.textOutcome && !row.replyTo && row.text === 'Photo');
        check(typeof row.jpeg === 'string' && row.jpeg.length <= 4 * Math.ceil(MAX_JPEG / 3) && row.jpeg.length % 4 === 0);
        const bytes = unpack(row.jpeg);
        checkPhotoJpeg(bytes);
        check(pack(bytes) === row.jpeg);
      }
    }
  }
}

// Keep the text, not the ability to send it. An interrupted POST may already
// have reached the relay; a held draft or definite refusal did not.
function archiveStatus(message: ChatMessage): Pick<Row, 'cancelled' | 'textOutcome'> {
  if (!message.isSent) return {};
  if (message.cancelled) return { cancelled: true };
  if (message.textOutcome) return { textOutcome: message.textOutcome };
  if (message.held || message.queued || message.failureReason || message.prekeyDenied) return { textOutcome: 'not sent' };
  if (message.pending || message.failed || message.retryExact) return { textOutcome: 'delivery uncertain' };
  return {};
}

export async function exportHistory(userId: string): Promise<Uint8Array> {
  await checkAccount(userId);
  const snapshot: Snapshot = { version: 1, userId, chats: [] };
  let contentLength = 0;
  for (const contact of await contacts()) {
    const { userId: peer, name, username, updatedAt, sessionOnly, fingerprint, rejectedFingerprint, trustRequired } = contact;
    checkId(peer);
    const messages: Row[] = [];
    // Even a deleted chat can carry an outstanding identity barrier. A pin is
    // continuity evidence, never a verification decision for the new phone.
    const pins = { fingerprint, rejectedFingerprint, trustRequired };
    if (sessionOnly) {
      snapshot.chats.push({ userId: peer, name: '', updatedAt: 0, sessionOnly, ...pins, messages });
      continue;
    }
    snapshot.chats.push({ userId: peer, name, username, updatedAt, ...pins, messages });
    for (const message of await committed<ChatMessage[]>(chatKey(peer), [])) {
      if (message.kind === 'identity-changed') continue;
      const { id, wireId, text, timestamp, isSent, replyTo, photo, caption } = message;
      const row: Row = { id, ...(wireId !== undefined ? { wireId } : {}), text, timestamp, isSent, ...archiveStatus(message) };
      if (replyTo) {
        row.replyTo = {
          ...(replyTo.id !== undefined ? { id: replyTo.id } : {}),
          ...(replyTo.owner !== undefined ? { owner: replyTo.owner } : {}),
          author: replyTo.author,
          snippet: replyTo.snippet,
        };
      }
      if (photo) {
        if (photo.state !== 'delivered') continue;
        const file = await readMedia(mediaKey(userId, peer, id));
        if (file === null) continue;
        row.jpeg = typeof file === 'string' ? file : file.jpeg;
        check(typeof row.jpeg === 'string');
        if (caption !== undefined) row.caption = caption;
      }
      contentLength += text.length + (row.caption?.length ?? 0) + (row.jpeg?.length ?? 0);
      checkSize(contentLength); // Stop loading large JPEGs before constructing the full JSON.
      messages.push(row);
    }
  }
  validate(snapshot, userId);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot));
  checkSize(bytes.byteLength);
  return bytes;
}

function decode(bytes: Uint8Array, userId: string): Snapshot {
  checkSize(bytes.byteLength);
  let snapshot: unknown;
  try {
    const json = new TextDecoder().decode(bytes);
    // The native UTF-8 polyfill does not support the decoder's fatal option.
    const encoded = new TextEncoder().encode(json);
    check(encoded.length === bytes.length && encoded.every((byte, i) => byte === bytes[i]));
    snapshot = JSON.parse(json);
  } catch {
    throw new Error('Invalid chat history.');
  }
  validate(snapshot, userId);
  return snapshot;
}

async function restoreChat(userId: string, chat: Chat) {
  const key = chatKey(chat.userId);
  const existing = new Map((await committed<ChatMessage[]>(key, [])).map(row => [row.id, row]));
  const additions: ChatMessage[] = [];
  for (const { jpeg, ...message } of chat.messages) {
    const current = existing.get(message.id);
    if (current && (current.kind || current.text !== message.text || current.timestamp !== message.timestamp ||
        current.isSent !== message.isSent || current.caption !== message.caption || !!current.photo !== !!jpeg)) {
      throw new Error('Conflicting local chat history.');
    }
    if (jpeg) {
      const name = mediaKey(userId, chat.userId, message.id);
      const file = await readMedia(name);
      if (file === null) await writeMedia(name, jpeg);
      else if ((typeof file === 'string' ? file : file.jpeg) !== jpeg) throw new Error('Conflicting local photo.');
    }
    if (!current) additions.push(jpeg ? { ...message, photo: { state: 'delivered', transfer: `history-${message.id}` } } : message);
  }
  if (additions.length) await updateFile<ChatMessage[]>(key, [], rows => {
    const ids = new Set(rows.map(row => row.id));
    return [...additions.filter(row => !ids.has(row.id)), ...rows];
  });
}

export async function importHistory(userId: string, bytes: Uint8Array): Promise<void> {
  const snapshot = decode(bytes, userId);
  await checkAccount(userId, true);
  // Commit media before bubbles and publish contacts last. After interruption,
  // a retry resumes by peer and message ID without replacing local edits.
  for (const chat of snapshot.chats) if (chat.messages.length) await restoreChat(userId, chat);
  const local = await contacts();
  const existing = new Map(local.map(contact => [contact.userId, contact]));
  const additions: StoredContact[] = [];
  for (const { messages, ...contact } of snapshot.chats) {
    const current = existing.get(contact.userId);
    if (current) {
      if ((contact.fingerprint && current.fingerprint !== contact.fingerprint) ||
          (contact.rejectedFingerprint && current.rejectedFingerprint !== contact.rejectedFingerprint) ||
          (contact.trustRequired && !current.trustRequired)) throw new Error('Conflicting local identity pin.');
      continue;
    }
    const last = messages.at(-1);
    const lastMessage = last ? (last.jpeg !== undefined ? (last.caption ? `Photo: ${last.caption}` : 'Photo') : last.text) : '';
    additions.push({ ...contact, lastMessage, unread: 0 });
  }
  if (additions.length) await Local.write('contacts', [...local, ...additions]);
}
