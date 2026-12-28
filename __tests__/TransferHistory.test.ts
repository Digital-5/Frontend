import { committed, readMedia, wipeChatFiles } from '../src/service/ChatFiles';
import * as Local from '../src/service/LocalStore';
import type { ChatMessage } from '../src/service/Messenger';
import { mediaKey } from '../src/service/PhotoJobs';
import * as Store from '../src/service/StoreKeys';
import { exportHistory, importHistory } from '../src/service/TransferHistory';
import { canRetry, sendStatus, textStatusLabel } from '../src/views/messageMeta';

jest.mock('../src/service/LocalStore', () => ({
  read: jest.fn(), write: jest.fn(), wipe: jest.fn(),
}));
jest.mock('../src/service/StoreKeys', () => ({ getValue: jest.fn() }));

const files = new Map<string, unknown>();
const encoder = new TextEncoder();
const encode = (value: unknown) => encoder.encode(JSON.stringify(value));
const self = 'self';
const photoKey = mediaKey(self, 'peer', 'pic');
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==';
const contact = { userId: 'peer', name: 'Alias', username: 'peer', updatedAt: 100, fingerprint: 'known-pin', trustRequired: true };
const received = { id: 'first', isSent: false, text: 'Grüße 🌍', timestamp: 1 };
const sent = { id: 'second', isSent: true, text: 'Hello', timestamp: 2, replyTo: { id: 'first', author: 'Alias', snippet: received.text } };
const photo = { id: 'pic', isSent: false, text: 'Photo', timestamp: 3, photo: { state: 'delivered', transfer: 'old-attempt' } };
const archive = { version: 1, userId: self, chats: [{ ...contact, messages: [received, sent, { ...photo, photo: undefined, jpeg }] }] };
let account: string | null;
let failWrite: string | undefined;

beforeEach(async () => {
  jest.mocked(Local.wipe).mockImplementation(async () => { files.clear(); });
  await wipeChatFiles();
  jest.clearAllMocks();
  account = null;
  failWrite = undefined;
  jest.mocked(Store.getValue).mockImplementation(async key => key === 'account' && account ? JSON.stringify({ userId: account }) : null);
  jest.mocked(Local.read).mockImplementation(async (name, fallback) => files.get(name) ?? fallback);
  jest.mocked(Local.write).mockImplementation(async (name, value) => {
    if (name === failWrite) throw new Error('Disk full');
    files.set(name, value);
  });
});

test('round-trips text, replies, local JPEGs and identity barriers, never verification, queues or media secrets', async () => {
  account = self;
  const tombstone = { userId: 'deleted', name: '', updatedAt: 0, sessionOnly: true, trustRequired: true,
    fingerprint: 'previous-pin', rejectedFingerprint: 'previous-pin' };
  files.set('contacts', [{ ...contact, verifiedFingerprint: 'private', lastInboxId: 123, unread: 4, lastMessage: 'stale' }, tombstone]);
  files.set('chat_deleted', [{ ...received, text: 'deleted text' }]);
  files.set('chat_peer', [received, sent, { ...received, kind: 'identity-changed', fingerprint: 'private' }, photo,
    { ...photo, id: 'queued', photo: { state: 'queued', transfer: 'private' } },
    { ...photo, id: 'queued-offline', isSent: true, photo: { state: 'queuedOffline', transfer: '' } }]);
  files.set(photoKey, { jpeg, attempt: { key: 'private', proof: 'private' } });
  files.set('outbox', ['private']);
  const bytes = await exportHistory(self);
  expect(new TextDecoder().decode(bytes)).not.toMatch(/private|verifiedFingerprint|lastInboxId|deleted text|old-attempt|queued|stale/);
  expect(jest.mocked(Local.read).mock.calls.map(([name]) => name)).toEqual(['contacts', 'chat_peer', photoKey]);

  await wipeChatFiles();
  account = null;
  await importHistory(self, bytes);
  expect(files.get('contacts')).toEqual([
    { ...contact, lastMessage: 'Photo', unread: 0 }, { ...tombstone, lastMessage: '', unread: 0 },
  ]);
  expect(await committed('chat_peer', [])).toEqual([received, sent, { ...photo, photo: { state: 'delivered', transfer: expect.any(String) } }]);
  expect(await readMedia(photoKey)).toBe(jpeg);
  expect(files.has('chat_deleted')).toBe(false);
  account = self;
  expect(await exportHistory(self)).toEqual(bytes);
});

test('unsent or uncertain text stays readable without any retry action or new success checkmark', async () => {
  account = self;
  files.set('contacts', [contact]);
  files.set('chat_peer', [
    {}, { pending: true }, { pending: true, queued: true }, { failed: true }, { failed: true, failureReason: 'inboxFull' },
    { held: true }, { cancelled: true }, { textOutcome: 'delivery uncertain', retryExact: true },
  ].map((state, i) => ({ ...sent, id: `m-${i}`, text: `message-${i}`, ...state })));
  const bytes = await exportHistory(self);
  await wipeChatFiles();
  account = null;
  await importHistory(self, bytes);
  const rows = await committed<ChatMessage[]>('chat_peer', []);
  expect(rows.map(sendStatus)).toEqual(['sent', 'failed', 'failed', 'failed', 'failed', 'failed', 'failed', 'failed']);
  expect(rows.map(textStatusLabel)).toEqual([
    'Sent to server', 'delivery uncertain', 'not sent', 'delivery uncertain', 'not sent', 'not sent', 'Not sent — cancelled', 'delivery uncertain',
  ]);
  expect(rows.some(canRetry)).toBe(false);
  expect(rows.map(row => row.text)).toEqual(Array.from({ length: 8 }, (_, i) => `message-${i}`));
  expect(files.has('outbox')).toBe(false);
});

test.each([photoKey, 'chat_peer', 'contacts'])('resumes a failed %s write without duplicate messages or lost media', async key => {
  const bytes = encode(archive);
  failWrite = key;
  await expect(importHistory(self, bytes)).rejects.toThrow('Disk full');
  expect(files.has('contacts')).toBe(false);
  if (key === 'contacts') {
    // Model reopening the app with only the committed records left.
    const disk = new Map(files);
    await wipeChatFiles();
    disk.forEach((value, name) => files.set(name, value));
  }
  failWrite = undefined;
  await importHistory(self, bytes);
  jest.mocked(Local.write).mockClear();
  await importHistory(self, bytes);
  expect(Local.write).not.toHaveBeenCalled();
  expect(files.get('contacts')).toHaveLength(1);
  expect(files.get('chat_peer')).toHaveLength(3);
  expect(files.get(photoKey)).toBe(jpeg);
});

test('binds the snapshot to both the signed-in account and an interrupted unsigned import', async () => {
  const bytes = encode(archive);
  await expect(importHistory('other', bytes)).rejects.toThrow();
  account = 'other';
  await expect(exportHistory(self)).rejects.toThrow(/account/);
  await expect(importHistory(self, bytes)).rejects.toThrow(/account/);
  expect(Local.write).not.toHaveBeenCalled();
  account = null;
  failWrite = 'chat_peer';
  await expect(importHistory(self, bytes)).rejects.toThrow('Disk full');
  failWrite = undefined;
  await expect(importHistory('other', encode({ ...archive, userId: 'other' }))).rejects.toThrow(/account/);
  expect(files.has('chat_peer')).toBe(false);
});

test('does not claim unowned local contacts or replace a conflicting message', async () => {
  files.set('contacts', [contact]);
  const bytes = encode(archive);
  await expect(importHistory(self, bytes)).rejects.toThrow(/account/);
  account = self;
  files.set('chat_peer', [{ ...received, text: 'A different local message' }]);
  await expect(importHistory(self, bytes)).rejects.toThrow(/conflicting/i);
  expect(Local.write).not.toHaveBeenCalled();
});

test('rejects malformed or unsafe data before staging any part of the snapshot', async () => {
  const badChat = (changes: object) => encode({ ...archive, chats: [...archive.chats, { ...contact, userId: 'next', messages: [], ...changes }] });
  for (const bytes of [
    new Uint8Array([0xff]), encode({ ...archive, version: 2 }), badChat({ userId: 'peer' }), badChat({ userId: '../peer' }),
    badChat({ verifiedFingerprint: 'known-pin' }), badChat({ messages: [received, received] }),
    badChat({ messages: [{ ...received, timestamp: -1 }] }), badChat({ messages: [{ ...sent, held: true }] }),
    badChat({ messages: [{ ...sent, replyTo: { ...sent.replyTo, session: 'forbidden' } }] }),
    badChat({ messages: [{ ...received, text: 'Photo', jpeg: 'YWJj' }] }),
  ]) await expect(importHistory(self, bytes)).rejects.toThrow();
  expect(Local.write).not.toHaveBeenCalled();
});

test('rejects oversize UTF-8 plaintext on both phones instead of truncating text', async () => {
  account = self;
  files.set('contacts', [contact]);
  files.set('chat_peer', [{ ...sent, text: '🌍'.repeat(2 * 1024 * 1024) }]);
  await expect(exportHistory(self)).rejects.toThrow('8 MiB');
  await expect(importHistory(self, new Uint8Array(8 * 1024 * 1024 + 1))).rejects.toThrow('8 MiB');
  expect(Local.write).not.toHaveBeenCalled();
});

test('export, import and restore preserve photo captions and Photo: lastMessage preview', async () => {
  account = self;
  const captioned = { ...photo, id: 'captioned-pic', caption: 'Golden hour 🌅' };
  const captionedKey = mediaKey(self, 'peer', 'captioned-pic');
  files.set('contacts', [contact]);
  files.set('chat_peer', [received, captioned]);
  files.set(captionedKey, { jpeg, attempt: { key: 'private', proof: 'private' } });

  const bytes = await exportHistory(self);
  await wipeChatFiles();
  account = null;
  await importHistory(self, bytes);
  expect(files.get('contacts')).toEqual([{ ...contact, lastMessage: 'Photo: Golden hour 🌅', unread: 0 }]);
  expect(await committed('chat_peer', [])).toEqual([
    received,
    { ...captioned, photo: { state: 'delivered', transfer: expect.any(String) } },
  ]);

  account = self;
  expect(await exportHistory(self)).toEqual(bytes);

  // Conflicting local caption must be rejected on restore.
  await wipeChatFiles();
  files.set('chat_peer', [received, { ...captioned, caption: 'Different caption' }]);
  await expect(importHistory(self, bytes)).rejects.toThrow(/conflicting/i);
});

test('rejects invalid photo captions and captions on non-photo rows', async () => {
  const badChat = (messages: object[]) => encode({ ...archive, chats: [{ ...contact, userId: 'next', messages }] });
  for (const bytes of [
    badChat([{ ...received, caption: 'Not a photo' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: '' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: '   ' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: '\n\t ' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: ' hi' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: 'hi ' }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: 123 }]),
    badChat([{ ...photo, photo: undefined, jpeg, caption: 'x'.repeat(501) }]),
  ]) {
    await expect(importHistory(self, bytes)).rejects.toThrow();
  }
  expect(Local.write).not.toHaveBeenCalled();
});
