import { randomBytes } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { encodePhoto, escapePhotoText, PHOTO_PREFIX, type PhotoDescriptor } from '../src/service/PhotoProtocol';

// Keep the real receive/dispatch, media validation and receipt job. Replace only
// the ratchet handoff (already-decrypted text), relay and device storage.
const self = 'reader';
const peer = 'sender';
const mockDownload = jest.fn<Promise<Uint8Array>, [string, string]>();
const mockReceipt = jest.fn();
const mockInbox = jest.fn();
jest.mock('../src/service/PhotoApi', () => ({
  enablePhotos: async () => {}, downloadPhoto: mockDownload, ackPhoto: mockReceipt,
}));
jest.mock('../src/service/api', () => ({ pendingEnvelopes: mockInbox, acknowledge: async () => {} }));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1 }));
jest.mock('../src/service/LocalStore', () => {
  const files = new Map<string, unknown>();
  return {
    read: async (key: string, fallback: unknown) => files.has(key) ? files.get(key) : fallback,
    peek: (key: string) => files.get(key),
    write: async (key: string, value: unknown) => { files.set(key, value); },
  };
});
jest.mock('../src/service/StoreKeys', () => {
  const values = new Map([
    ['account', JSON.stringify({ userId: self, username: self })],
    ['identity', 'fixture identity'], [`session_${peer}`, 'fixture session'],
  ]);
  return {
    getValue: async (key: string) => values.get(key) ?? null,
    saveValue: async (key: string, value: string) => { values.set(key, value); },
  };
});
jest.mock('../src/crypto/engine', () => ({ call: async (op: string, args: { content: string }) => {
  if (op === 'authToken') return 'fixture';
  if (op === 'decrypt') return { text: args.content, session: 'fixture session', fingerprint: 'fixture' };
  throw new Error(`Unexpected operation: ${op}`);
} }));

// Solid-color 2×1 CMYK JPEG (four frame/scan components) and 1×1 grayscale PNG.
const jpeg = Buffer.from('/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAIBgYHBgUIBwcHCQkICgwUDQwLCwwZEhMPFB0aHx4dGhwcICQuJyAiLCMcHCg3KSwwMTQ0NB8nOT04MjwuMzQy/8AAFAgAAQACBEMRAE0RAFkRAEsRAP/EABUAAQEAAAAAAAAAAAAAAAAAAAcB/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAA4EQwBNAFkASwAAPwB/Q/n9/9k=', 'base64');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==', 'base64');
const id = '00000000-0000-4000-8000-000000000001';
const first = '00000000-0000-4000-8000-000000000002';
const retry = '00000000-0000-4000-8000-000000000003';

// A fixture peer seals normal image bytes independently of the app's send-side JPEG check.
function photo(bytes = jpeg, sender = peer, transfer = first) {
  const key = randomBytes(32), nonce = randomBytes(24);
  const d: PhotoDescriptor = { v: 1, kind: 'photo', id, transfer, key: key.toString('base64'),
    proof: randomBytes(32).toString('hex'), expiresAt: Date.now() + 60_000 };
  const aad = Buffer.from(JSON.stringify(['D5:photo', 1, sender, self, id, transfer, d.proof]));
  const ciphertext = Buffer.concat([nonce, xchacha20poly1305(key, nonce, aad).encrypt(bytes)]);
  return { d, ciphertext };
}

let messenger: typeof import('../src/service/Messenger');
beforeEach(() => {
  jest.resetModules();
  mockInbox.mockReset().mockResolvedValue([]);
  mockDownload.mockReset();
  mockReceipt.mockReset().mockResolvedValue(undefined);
  messenger = jest.requireActual('../src/service/Messenger');
});

async function receive(content: string, envelopeId = 1) {
  mockInbox.mockResolvedValueOnce([{ id: envelopeId, type: 'RATCHET', content, senderUserId: peer,
    recipientUserId: self, senderDeviceId: 1, recipientDeviceId: 1 }]);
  await messenger.pollMessages();
  // Only promise-based in-memory work remains (unless the test holds a download open).
  await nextTurn();
}

test.each(['sender mismatch', 'truncated download', 'authenticated PNG'] as const)(
  '%s: the recipient withholds both the image and its receipt', async reason => {
    const { d, ciphertext } = photo(reason === 'authenticated PNG' ? png : jpeg,
      reason === 'sender mismatch' ? 'other-sender' : peer);
    mockDownload.mockResolvedValue(reason === 'truncated download' ? ciphertext.subarray(0, -1) : ciphertext);
    await receive(encodePhoto(d));
    expect(mockDownload).toHaveBeenCalledWith('fixture', d.transfer);
    expect((await messenger.getMessages(peer))[0].photo?.state).toBe('failed');
    expect(await messenger.getPhotoData(peer, id)).toBeNull();
    expect(mockReceipt).not.toHaveBeenCalled();
  },
);

test.each(['malformed record', 'escaped literal'] as const)(
  '%s stays out of the media queue and has the right contact preview', async kind => {
    const literal = encodePhoto(photo().d);
    const escaped = kind === 'escaped literal';
    const text = escaped ? literal : '[Photo]';
    // The first pin may create the contact after the receive journal was timestamped.
    let tick = 1_000;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => ++tick);
    try { await receive(escaped ? escapePhotoText(literal) : PHOTO_PREFIX + 'unfinished'); }
    finally { clock.mockRestore(); }
    const [row] = await messenger.getMessages(peer);
    expect(row.text).toBe(text);
    expect(row.photo).toBeUndefined();
    expect((await messenger.getContacts())[0].lastMessage).toBe(text);
    expect(mockDownload).not.toHaveBeenCalled();
  },
);

function pendingDownload() {
  let finish!: (bytes: Uint8Array) => void;
  const pending = new Promise<Uint8Array>(resolve => { finish = resolve; });
  return { pending, finish };
}

test('an in-flight download finishing after supersession cannot save or receipt the old transfer', async () => {
  const old = photo(), fresh = photo(jpeg, peer, retry);
  fresh.d.expiresAt = old.d.expiresAt + 1000;
  const a = pendingDownload(), b = pendingDownload();
  mockDownload.mockReturnValueOnce(a.pending).mockReturnValueOnce(b.pending);
  await receive(encodePhoto(old.d));
  await receive(encodePhoto(fresh.d), 2);
  expect(mockDownload.mock.calls.map(([, transfer]) => transfer)).toEqual([first, retry]);

  a.finish(old.ciphertext);
  await nextTurn();
  expect((await messenger.getMessages(peer))[0].photo).toMatchObject({ transfer: retry, state: 'waiting' });
  expect(await messenger.getPhotoData(peer, id)).toBeNull();
  expect(mockReceipt).not.toHaveBeenCalled();

  b.finish(fresh.ciphertext);
  await nextTurn();
  expect(await messenger.getPhotoData(peer, id)).toBe(jpeg.toString('base64'));
  expect(mockReceipt.mock.calls).toEqual([['fixture', retry, fresh.d.proof]]);
});

test('malformed descriptor with a secret caption never leaks the caption or descriptor', async () => {
  const secretCaption = 'private meeting code 4829';
  const malformed = PHOTO_PREFIX + JSON.stringify({ ...photo().d, caption: secretCaption, extra: true });
  await receive(malformed);
  const [row] = await messenger.getMessages(peer);
  expect(row.text).toBe('[Photo]');
  expect(row.caption).toBeUndefined();
  expect(row.photo).toBeUndefined();
  const [contact] = await messenger.getContacts();
  expect(contact.lastMessage).toBe('[Photo]');
  expect(JSON.stringify([row, contact])).not.toContain(secretCaption);
  expect(JSON.stringify([row, contact])).not.toContain(PHOTO_PREFIX);
  expect(mockDownload).not.toHaveBeenCalled();
});

test('caption rides inside the E2EE descriptor only; blob AAD and metadata stay clean', async () => {
  const { d, ciphertext } = photo();
  const withCaption: PhotoDescriptor = { ...d, caption: 'Beach sunrise' };
  mockDownload.mockResolvedValueOnce(ciphertext);
  await receive(encodePhoto(withCaption));
  await nextTurn();
  const [row] = await messenger.getMessages(peer);
  const [contact] = await messenger.getContacts();
  expect(row.text).toBe('Photo');
  expect(row.caption).toBe('Beach sunrise');
  expect(row.photo?.state).toBe('delivered');
  expect(contact.lastMessage).toBe('Photo: Beach sunrise');
  expect(await messenger.getPhotoData(peer, id)).toBe(jpeg.toString('base64'));
  expect(mockReceipt).toHaveBeenCalledWith('fixture', d.transfer, d.proof);
  for (const secret of [d.key, d.proof, PHOTO_PREFIX]) {
    expect(JSON.stringify([row, contact])).not.toContain(secret);
  }
});
