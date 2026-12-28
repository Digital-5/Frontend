import type { PhotoDescriptor } from '../src/service/PhotoProtocol';

// A fresh Messenger module models each launch. Only the two durable stores survive it.
const mockDisk = new Map<string, unknown>();
const mockSecure = new Map<string, string>();
const mockCache = new Map<string, unknown>();
const mockWrite = jest.fn(async (name: string, value: unknown) => {
  mockCache.set(name, value); mockDisk.set(name, JSON.parse(JSON.stringify(value)));
});
const mockSave = jest.fn(async (name: string, value: string) => { mockSecure.set(name, value); });
const mockDelete = jest.fn(async (name: string) => { mockSecure.delete(name); });
const mockApi = { enablePhotos: jest.fn(), uploadPhoto: jest.fn(), photoStatus: jest.fn(), downloadPhoto: jest.fn(), ackPhoto: jest.fn() };
const mockRelay = { ...jest.requireActual<typeof import('../src/service/api')>('../src/service/api'), textReplaySupported: jest.fn(async () => false), pendingEnvelopes: jest.fn(), sendEnvelope: jest.fn(), acknowledge: jest.fn(), fetchBundle: jest.fn(), pendingSenderIdentity: jest.fn() };
const mockCrypto = jest.fn();
let mockSeq = 0;
const mockProtocol = {
  PHOTO_PREFIX: 'control:', MAX_PHOTO_CAPTION_LENGTH: 500,
  normalizePhotoCaption: (caption?: string) => {
    const trimmed = caption?.trim();
    return trimmed ? trimmed : undefined;
  },
  newPhotoId: () => `fixture-${++mockSeq}`,
  validatePhotoBase64: jest.fn(),
  sealPhoto: jest.fn(), openPhoto: jest.fn(), encodePhoto: (d: PhotoDescriptor) => 'control:' + JSON.stringify(d),
  decodePhoto: (text: string) => text.startsWith('control:') ? JSON.parse(text.slice(8)) : null,
  escapePhotoText: (text: string) => text.startsWith('control:') ? 'escaped:' + text : text,
  unescapePhotoText: (text: string) => text.replace(/^escaped:/, ''),
};
jest.mock('../src/service/PhotoProtocol', () => mockProtocol);
jest.mock('../src/service/PhotoApi', () => mockApi);
jest.mock('../src/crypto/engine', () => ({ call: mockCrypto }));
jest.mock('../src/service/api', () => mockRelay);
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'fixture' }));
jest.mock('../src/service/StoreKeys', () => ({
  getValue: async (name: string) => mockSecure.get(name) ?? null, saveValue: mockSave, deleteValue: mockDelete,
}));
jest.mock('../src/service/LocalStore', () => ({
  read: async (name: string, fallback: unknown) => {
    if (!mockCache.has(name)) mockCache.set(name, mockDisk.get(name) ?? fallback);
    return mockCache.get(name);
  }, peek: (name: string) => mockCache.get(name), write: mockWrite,
}));
function launch(): typeof import('../src/service/Messenger') {
  mockCache.clear(); jest.resetModules(); return require('../src/service/Messenger');
}
const expiresAt = 1900000000000;
const queued = { expiresAt, state: 'QUEUED', receipt: null };
const jpeg = 'fixtureJpeg';
const containsJpeg = (v: unknown) => v === jpeg || (v as { jpeg?: string } | null)?.jpeg === jpeg;
let messenger: ReturnType<typeof launch>;
beforeEach(() => {
  jest.clearAllMocks(); Object.values(mockApi).forEach(fn => fn.mockReset());
  mockRelay.sendEnvelope.mockReset(); mockRelay.acknowledge.mockReset(); mockDisk.clear(); mockSecure.clear(); mockSeq = 0;
  mockSecure.set('account', JSON.stringify({ userId: 'self', username: 'self' }));
  mockRelay.pendingSenderIdentity.mockReset().mockResolvedValue({ identityKey: 'peer-key' });
  for (const k of ['spk_1', 'kem_3', 'opk_2']) mockSecure.set(k, 'fixture-key');
  mockRelay.fetchBundle.mockReset().mockResolvedValue({ identityKey: 'peer-key' });
  mockSecure.set('identity', 'fixture identity'); mockSecure.set('session_peer', 'start');
  mockApi.enablePhotos.mockResolvedValue(undefined); mockRelay.pendingEnvelopes.mockResolvedValue([]);
  mockApi.uploadPhoto.mockResolvedValue(queued); mockApi.photoStatus.mockResolvedValue(queued);
  mockApi.downloadPhoto.mockResolvedValue(new Uint8Array([42])); mockProtocol.openPhoto.mockReturnValue(jpeg);
  mockProtocol.sealPhoto.mockImplementation((_jpeg, _id, transfer) => ({
    ciphertext: new Uint8Array([42, mockSeq]), key: 'key-' + transfer, proof: 'proof-' + transfer, receiptHash: 'hash-' + transfer,
  }));
  mockCrypto.mockImplementation(async (op, args) => {
    if (op === 'authToken') return 'auth';
    if (op === 'ownFingerprint') return 'self-fp';
    if (op === 'safetyNumber') return `11111 22222 33333 44444 55555 66666 77777 88888 99999 00000 12345 ${args.remoteIdentityKey === 'new-key' ? '54321' : '67890'}`;
    if (op === 'safetyNumberQr') return `D5:sn:1:self:${args.remoteIdentityKey}`;
    if (op === 'verifySafetyNumberQr') return args.scanned === `D5:sn:1:self:${args.remoteIdentityKey}` ? 'match' : 'mismatch';
    if (op === 'bundlePeer') return { remoteIdentityKey: args.identityKey, fingerprint: args.identityKey === 'peer-key' ? 'fp' : 'new-fp' };
    if (op === 'sessionPeer') {
      if (args.session.startsWith('{')) {
        const { remoteIdentityKey, pendingPreKey } = JSON.parse(args.session);
        return { remoteIdentityKey, pending: !!pendingPreKey, fingerprint: 'fp' };
      }
      return { remoteIdentityKey: 'peer-key', pending: false, fingerprint: 'fp' };
    }
    if (op === 'encrypt' || op === 'initiate') return { type: op === 'initiate' ? 'INITIAL' : 'RATCHET', content: 'ct-' + args.session,
      session: (args.session ?? 'initial') + '+', fingerprint: 'fp', remoteIdentityKey: 'peer-key' };
    if (op === 'decrypt' || op === 'respond') return { text: args.content, session: (args.session ?? 'initial') + '+',
      fingerprint: 'fp', ...(op === 'respond' ? { usedOneTimePreKeyId: 2, usedOneTimeKemPreKeyId: 3 } : {}) };
    if (op === 'inspect') return { initial: true, signedPreKeyId: 1, kemPreKeyId: 3, oneTimePreKeyId: 2 };
    throw Error('unexpected crypto operation');
  });
  messenger = launch();
});

test('queues one E2EE descriptor with server expiry; media is local, scoped, and absent from chat metadata', async () => {
  await messenger.sendPhoto('peer', jpeg);
  const [m] = await messenger.getMessages('peer');
  expect(m).toMatchObject({ isSent: true, photo: { state: 'queued', expiresAt } });
  expect(await messenger.getPhotoData('peer', m.id)).toBe(jpeg);
  expect(await messenger.getPhotoData('other', m.id)).toBeNull();
  const d = mockProtocol.decodePhoto(mockCrypto.mock.calls.find(([op]) => op === 'encrypt')![1].text);
  expect(d).toMatchObject({ id: m.id, expiresAt, key: 'key-' + d.transfer, proof: 'proof-' + d.transfer });
  expect(mockApi.uploadPhoto).toHaveBeenCalledWith('auth', 'peer', d.transfer, new Uint8Array([42, 2]), 'hash-' + d.transfer, 'peer-key');
  expect(mockRelay.sendEnvelope).toHaveBeenCalledWith('auth', expect.objectContaining({ content: 'ct-start', recipientIdentityKey: 'peer-key' }),
    { photoTransferId: d.transfer });
  for (const value of [m, await messenger.getContacts()]) {
    for (const privateValue of [jpeg, d.key, d.proof, 'control:']) expect(JSON.stringify(value)).not.toContain(privateValue);
  }
});

test('a lost POST response is retried on an empty inbox after restart without encrypting again or rewinding', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(new Error('connection lost'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [m] = await messenger.getMessages('peer');
  const first = mockRelay.sendEnvelope.mock.calls[0][1];
  // A text can advance this session while the descriptor POST is uncertain.
  await messenger.sendText('peer', 'later');
  expect(mockSecure.get('session_peer')).toBe('start++');
  messenger = launch(); await messenger.pollMessages();
  expect(mockRelay.sendEnvelope.mock.calls.at(-1)?.[1]).toEqual(first);
  expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
  expect(mockSecure.get('session_peer')).toBe('start++');
  expect((await messenger.getMessages('peer'))[0]).toMatchObject({ id: m.id, photo: { state: 'queued' } });
});

test('transport retry uses exactly the staged upload; manual retry seals afresh on the current session in the original bubble', async () => {
  mockApi.uploadPhoto.mockRejectedValueOnce(new Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [first] = await messenger.getMessages('peer');
  messenger = launch(); await messenger.pollMessages();
  expect(mockApi.uploadPhoto.mock.calls[1]).toEqual(mockApi.uploadPhoto.mock.calls[0]);
  expect(mockProtocol.sealPhoto).toHaveBeenCalledTimes(1);
  await messenger.sendText('peer', 'later');
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'EXPIRED' });
  messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('expired');
  await messenger.retryPhoto('peer', first.id);
  const [retry, text] = await messenger.getMessages('peer');
  expect([retry.id, retry.timestamp, text.text]).toEqual([first.id, first.timestamp, 'later']);
  expect(mockProtocol.sealPhoto).toHaveBeenCalledTimes(2);
  expect(retry.photo?.transfer).not.toBe(first.photo?.transfer);
  expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt').at(-1)?.[1].session).toBe('start++');
  const proof = 'proof-' + first.photo?.transfer;
  mockApi.photoStatus.mockImplementation(async (_token, transfer) => ({ ...queued, state: 'DELIVERED', receipt: transfer === first.photo?.transfer ? proof : 'wrong' }));
  messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
  const queries = mockApi.photoStatus.mock.calls.length;
  await messenger.pollMessages(); expect(mockApi.photoStatus).toHaveBeenCalledTimes(queries);
});

const descriptor = (transfer = 'remote-transfer'): PhotoDescriptor => ({ v: 1, kind: 'photo', id: 'remote-id', transfer, key: 'fixture', proof: 'private-proof-' + transfer, expiresAt });
const envelope = (id: number, content: string) => ({ id, content, senderUserId: 'peer', senderDeviceId: 1, recipientUserId: 'self', recipientDeviceId: 1, type: 'RATCHET' });
const turn = () => new Promise<void>(r => setTimeout(r, 0));
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); ++i) await turn();
  expect(check()).toBe(true);
}

test('a suspended download does not block the next inbox poll; proof follows validation and durable media save', async () => {
  const d = descriptor();
  let unblock!: () => void;
  mockApi.downloadPhoto.mockImplementationOnce(() => new Promise(r => { unblock = () => r(new Uint8Array([99])); }));
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d))]);
  await messenger.pollMessages(); await until(() => !!unblock);
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(2, 'later')]); await messenger.pollMessages();
  const [photo, text] = await messenger.getMessages('peer');
  expect(photo).toMatchObject({ id: d.id, photo: { state: 'waiting' } }); expect(text.text).toBe('later');
  expect(mockRelay.acknowledge).toHaveBeenCalledWith('auth', 1); expect(mockApi.ackPhoto).not.toHaveBeenCalled();
  mockApi.ackPhoto.mockImplementationOnce(async () => { expect([...mockDisk.values()].some(containsJpeg)).toBe(true); });
  unblock(); await until(() => mockApi.ackPhoto.mock.calls.length > 0); await turn();
  expect(mockProtocol.openPhoto).toHaveBeenCalledWith(new Uint8Array([99]), d, 'peer', 'self');
  expect(mockApi.ackPhoto).toHaveBeenCalledWith('auth', d.transfer, d.proof);
  expect(await messenger.getPhotoData('peer', photo.id)).toBe(jpeg);
  expect(JSON.stringify(await messenger.getMessages('peer'))).not.toContain(d.proof);
});

test('decryption result survives failed initial-session commit: no consumed prekey, duplicate bubble or second decrypt', async () => {
  mockSecure.delete('session_peer');
  const text = 'handshake text'; mockRelay.pendingEnvelopes.mockResolvedValueOnce([{ ...envelope(3, text), type: 'INITIAL' }]);
  mockSave.mockRejectedValueOnce(Error('disk full'));
  await expect(messenger.pollMessages()).rejects.toThrow();
  expect(mockDelete).not.toHaveBeenCalled(); expect(mockRelay.acknowledge).not.toHaveBeenCalled();
  messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer')).map(m => m.text)).toEqual([text]);
  expect(mockCrypto.mock.calls.filter(([op]) => op === 'respond')).toHaveLength(1);
  expect(mockDelete).toHaveBeenCalledWith('opk_2'); expect(mockDelete).toHaveBeenCalledWith('kem_3');
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(3, text)]); await messenger.pollMessages();
  expect(mockRelay.acknowledge).toHaveBeenCalledWith('auth', 3);
  expect((await messenger.getContacts())[0].unread).toBe(1);
});

test('advertises capability before first inbox fetch, but text works on a legacy relay and reserved text is escaped', async () => {
  mockApi.enablePhotos.mockRejectedValueOnce(Object.assign(Error(), { status: 404 }));
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, 'escaped:control:literal')]);
  await messenger.pollMessages(); await messenger.pollMessages();
  expect(mockApi.enablePhotos).toHaveBeenCalledTimes(1);
  expect(mockApi.enablePhotos.mock.invocationCallOrder[0]).toBeLessThan(mockRelay.pendingEnvelopes.mock.invocationCallOrder[0]);
  expect((await messenger.getMessages('peer'))[0].text).toBe('control:literal');
  await messenger.sendText('peer', 'control:user');
  expect(mockCrypto).toHaveBeenCalledWith('encrypt', expect.objectContaining({ text: 'escaped:control:user' }));
});

test('a saved photo is visible even if the ACK response is lost; relaunch retries proof without downloading', async () => {
  const d = descriptor();
  mockApi.ackPhoto.mockRejectedValueOnce(Error('offline'));
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d))]);
  await messenger.pollMessages(); await until(() => mockApi.ackPhoto.mock.calls.length > 0); await turn();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
  messenger = launch(); await messenger.pollMessages(); await until(() => mockApi.ackPhoto.mock.calls.length === 2); await turn();
  expect(mockApi.downloadPhoto).toHaveBeenCalledTimes(1);
  expect(mockApi.ackPhoto).toHaveBeenLastCalledWith('auth', d.transfer, d.proof);
  messenger = launch(); await messenger.pollMessages(); expect(mockApi.ackPhoto).toHaveBeenCalledTimes(2);
});

test('a sender ignores a forged delivery status; an authentic late receipt reconciles an expired bubble without a resend', async () => {
  await messenger.sendPhoto('peer', jpeg);
  const [m] = await messenger.getMessages('peer'); const transfer = m.photo!.transfer;
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'DELIVERED', receipt: 'not-the-proof' });
  messenger = launch(); await messenger.pollMessages(); expect((await messenger.getMessages('peer'))[0].photo?.state).not.toBe('delivered');
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'EXPIRED' });
  messenger = launch(); await messenger.pollMessages(); expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('expired');
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'DELIVERED', receipt: 'proof-' + transfer });
  messenger = launch(); await messenger.pollMessages(); expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
  expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
});

test('a delayed old retry descriptor cannot supersede a newer waiting transfer', async () => {
  const fresh = descriptor('fresh'), stale = { ...descriptor('stale'), expiresAt: expiresAt - 3000 };
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(fresh)), envelope(2, mockProtocol.encodePhoto(stale))]);
  await messenger.pollMessages(); await until(() => mockApi.ackPhoto.mock.calls.length > 0); await turn();
  expect(mockApi.ackPhoto).toHaveBeenCalledWith('auth', fresh.transfer, fresh.proof);
  expect(await messenger.getMessages('peer')).toHaveLength(1);
  expect((await messenger.getContacts())[0].unread).toBe(1);
});

test('an envelope ACK failure does not prevent saving later text or starting its independent media job', async () => {
  const d = descriptor();
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d)), envelope(2, 'later text')]);
  mockRelay.acknowledge.mockRejectedValueOnce(Error('lost response'));
  await messenger.pollMessages().catch(() => undefined); await turn();
  expect((await messenger.getMessages('peer')).map(m => m.text)).toEqual(['Photo', 'later text']);
  expect(mockApi.ackPhoto).toHaveBeenCalledWith('auth', d.transfer, d.proof);
});

test('manual retry reconciles a valid late receipt before spending another transfer', async () => {
  await messenger.sendPhoto('peer', jpeg);
  const [m] = await messenger.getMessages('peer');
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'EXPIRED' });
  messenger = launch(); await messenger.pollMessages();
  mockApi.photoStatus.mockResolvedValueOnce({ ...queued, state: 'DELIVERED', receipt: 'proof-' + m.photo?.transfer });
  await messenger.retryPhoto('peer', m.id);
  expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
});

test('an unconfirmed sender can retry after the server-issued deadline even if the status row is gone', async () => {
  mockApi.uploadPhoto.mockResolvedValueOnce({ ...queued, expiresAt: Date.now() - 1 });
  await messenger.sendPhoto('peer', jpeg);
  mockApi.photoStatus.mockRejectedValueOnce(Object.assign(Error(), { status: 404 }));
  messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('expired');
  expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(1);
});

test('manual retry of an uncertain POST allocates a fresh transfer even when the old POST is unavailable', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [m] = await messenger.getMessages('peer'); const old = mockRelay.sendEnvelope.mock.calls[0][1];
  mockRelay.sendEnvelope.mockImplementation(async (_token, body) => { if (body.content === old.content) throw Error('unavailable'); });
  await messenger.retryPhoto('peer', m.id);
  expect(mockProtocol.sealPhoto).toHaveBeenCalledTimes(2);
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('queued');
  mockRelay.sendEnvelope.mockResolvedValue(undefined); messenger = launch(); await messenger.pollMessages();
  expect(mockRelay.sendEnvelope).toHaveBeenLastCalledWith('auth', old, { photoTransferId: m.photo!.transfer });
  expect(mockSecure.get('session_peer')).toBe('start++');
});

test('late proof for the first attempt still wins after a manual retry is rejected before upload', async () => {
  await messenger.sendPhoto('peer', jpeg);
  const [m] = await messenger.getMessages('peer'); const original = m.photo!.transfer;
  mockApi.photoStatus.mockResolvedValue({ ...queued, state: 'EXPIRED' });
  messenger = launch(); await messenger.pollMessages();
  mockApi.uploadPhoto.mockRejectedValueOnce(Object.assign(Error(), { status: 409 }));
  await expect(messenger.retryPhoto('peer', m.id)).rejects.toThrow();
  mockApi.photoStatus.mockImplementation(async (_token, transfer) => ({ ...queued, state: 'DELIVERED', receipt: transfer === original ? 'proof-' + original : null }));
  messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
});

test('a rejected media write never leaks proof, even when the store has already updated its cache', async () => {
  const d = descriptor(); const persist = mockWrite.getMockImplementation()!;
  mockWrite.mockImplementation(async (name, value) => {
    if (!containsJpeg(value)) return persist(name, value);
    mockCache.set(name, value); throw Error('disk full');
  });
  try {
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d))]);
    await messenger.pollMessages(); await until(() => mockWrite.mock.calls.some(([, v]) => containsJpeg(v))); await turn();
    expect(mockApi.ackPhoto).not.toHaveBeenCalled();
  } finally { mockWrite.mockImplementation(persist); }
  messenger = launch(); await messenger.pollMessages(); await until(() => mockApi.ackPhoto.mock.calls.length > 0); await turn();
  expect(mockProtocol.openPhoto).toHaveBeenCalledTimes(2);
});

test('rejects invalid authenticated image data without disclosing the proof or stalling text', async () => {
  mockProtocol.openPhoto.mockImplementationOnce(() => { throw Error('Invalid JPEG'); });
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(descriptor())), envelope(2, 'next')]);
  await messenger.pollMessages(); await turn();
  const [photo, text] = await messenger.getMessages('peer');
  expect(photo.photo?.state).toBe('failed'); expect(text.text).toBe('next');
  expect(await messenger.getPhotoData('peer', photo.id)).toBeNull(); expect(mockApi.ackPhoto).not.toHaveBeenCalled();
  messenger = launch(); await messenger.pollMessages(); expect(mockApi.downloadPhoto).toHaveBeenCalledTimes(1);
});

test('replays a durable receive result on launch even when the inbox fetch is offline', async () => {
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, 'offline recovery')]); mockSave.mockRejectedValueOnce(Error('disk'));
  await expect(messenger.pollMessages()).rejects.toThrow();
  messenger = launch(); mockRelay.pendingEnvelopes.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.pollMessages()).rejects.toThrow();
  expect((await messenger.getMessages('peer')).map(m => m.text)).toEqual(['offline recovery']);
});

test('a failed session commit stops later photo preparations from encrypting with the uncommitted session', async () => {
  for (let i = 0; i < 2; i++) {
    mockApi.uploadPhoto.mockRejectedValueOnce(Error('offline')); await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  }
  mockSave.mockRejectedValueOnce(Error('disk'));
  messenger = launch(); await messenger.pollMessages().catch(() => undefined);
  expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  messenger = launch(); await messenger.pollMessages();
  expect(mockRelay.sendEnvelope.mock.calls.map(([, e]) => e.content).sort()).toEqual(['ct-start', 'ct-start+']);
  expect(mockSecure.get('session_peer')).toBe('start++');
});

test('an ahead device clock cannot overrule an authoritative QUEUED status', async () => {
  const validOnServer = { ...queued, expiresAt: Date.now() - 1 };
  mockApi.uploadPhoto.mockResolvedValue(validOnServer); mockApi.photoStatus.mockResolvedValue(validOnServer);
  await messenger.sendPhoto('peer', jpeg); messenger = launch(); await messenger.pollMessages();
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('queued');
});

test.each(['bubble', 'receipt job'])('restart after JPEG save and failed %s commit recovers without relay bytes', async (stopAt) => {
  const d = descriptor(); const persist = mockWrite.getMockImplementation()!; let interrupted = false;
  mockWrite.mockImplementation(async (name, v) => {
    const afterJPEG = [...mockDisk.values()].some(containsJpeg);
    const atBubble = name === 'chat_peer' && JSON.stringify(v).includes('delivered');
    const atReceiptJob = name.startsWith('photo_jobs_') && JSON.stringify(v).includes('"saved":true');
    if (afterJPEG && (stopAt === 'bubble' ? atBubble : atReceiptJob)) {
      interrupted = true; mockCache.set(name, v); throw Error('power cut');
    }
    return persist(name, v);
  });
  try {
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d))]);
    await messenger.pollMessages(); await until(() => interrupted); await turn();
    expect(mockApi.ackPhoto).not.toHaveBeenCalled();
    if (stopAt === 'bubble') expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('waiting');
  } finally { mockWrite.mockImplementation(persist); }
  mockApi.downloadPhoto.mockRejectedValue(Object.assign(Error(), { status: 410 }));
  messenger = launch(); await messenger.pollMessages(); await until(() => mockApi.ackPhoto.mock.calls.length > 0); await turn();
  expect(mockDisk.get('chat_peer')).toEqual([expect.objectContaining({ photo: expect.objectContaining({ state: 'delivered' }) })]);
  expect(mockApi.ackPhoto).toHaveBeenCalledWith('auth', d.transfer, d.proof);
  expect(mockApi.downloadPhoto).toHaveBeenCalledTimes(1);
});

test('a warm retry cannot mistake a rejected delivered bubble write for durable state', async () => {
  const persist = mockWrite.getMockImplementation()!; let rejected = false;
  mockWrite.mockImplementation(async (name, v) => {
    if (name === 'chat_peer' && JSON.stringify(v).includes('delivered')) {
      rejected = true; mockCache.set(name, v); throw Error('chat disk full');
    }
    return persist(name, v);
  });
  try {
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(descriptor()))]);
    await messenger.pollMessages(); await until(() => rejected); await turn();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    try { await messenger.pollMessages().catch(() => undefined); await turn(); } finally { clock.mockRestore(); }
    expect(mockApi.ackPhoto).not.toHaveBeenCalled();
  } finally { mockWrite.mockImplementation(persist); }
});

test.each(['alpha', 'zulu'])('crossed authenticated INITIAL from %s preserves both ratchets across restart', async peer => {
  const branch = (tag: string, identity = 'pinned', pending = false) => JSON.stringify({ v: 1, type: 'session', remoteIdentityKey: identity,
    pendingPreKey: pending ? { ephemeralKey: 'fixture' } : null, tag });
  const outbound = branch('out', 'pinned', true), inbound = branch('in');
  mockSecure.set('session_' + peer, outbound);
  const base = mockCrypto.getMockImplementation()!;
  mockCrypto.mockImplementation(async (op, args) => {
    if (op === 'decrypt') {
      const { tag } = JSON.parse(args.session);
      if (args.content !== 'on-' + tag) return null;
      return { session: branch(tag), text: tag, fingerprint: 'fp' };
    }
    if (op === 'respond') return { session: inbound, text: 'crossed', fingerprint: 'fp', usedOneTimePreKeyId: 2 };
    return base(op, args);
  });
  const e = (id: number, content: string) => ({ ...envelope(id, content), senderUserId: peer });
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([{ ...e(1, 'their-initial'), type: 'INITIAL' }]);
  await messenger.pollMessages();
  messenger = launch(); mockRelay.pendingEnvelopes.mockResolvedValueOnce([e(2, 'on-out'), e(3, 'on-in')]);
  await messenger.pollMessages();
  expect((await messenger.getMessages(peer)).map(m => m.text)).toEqual(['crossed', 'out', 'in']);
  expect(JSON.parse(mockSecure.get('session_' + peer)!).tag).toBe(peer < 'self' ? 'in' : 'out');
});

test('crossed INITIAL authenticated by a different identity neither replaces a session nor burns prekeys', async () => {
  const primary = JSON.stringify({ v: 1, type: 'session', pendingPreKey: {}, remoteIdentityKey: 'pinned' });
  mockSecure.set('session_peer', primary);
  const base = mockCrypto.getMockImplementation()!;
  mockCrypto.mockImplementation(async (op, args) => {
    if (op === 'decrypt') return null;
    if (op === 'respond') return { session: JSON.stringify({ v: 1, type: 'session', remoteIdentityKey: 'different' }),
      fingerprint: 'untrusted', usedOneTimePreKeyId: 2, text: 'untrusted' };
    return base(op, args);
  });
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([{ ...envelope(1, 'new initial'), type: 'INITIAL' }]); await messenger.pollMessages();
  expect(await messenger.getMessages('peer')).toEqual([]); expect(mockDelete).not.toHaveBeenCalled();
  expect(mockSecure.get('session_peer')).toBe(primary); expect(mockRelay.acknowledge).not.toHaveBeenCalled();
});

test('a newer descriptor on cold launch does not discard the durable, unacknowledged old image', async () => {
  const d = descriptor('old'); const persist = mockWrite.getMockImplementation()!; let stopped = false;
  mockWrite.mockImplementation(async (name, value) => {
    if (name === 'chat_peer' && JSON.stringify(value).includes('delivered')) { stopped = true; throw Error('crash'); }
    return persist(name, value);
  });
  try {
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(d))]);
    await messenger.pollMessages(); await until(() => stopped); await turn();
  } finally { mockWrite.mockImplementation(persist); }
  const fresh = { ...descriptor('new'), expiresAt: d.expiresAt + 1000 };
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(2, mockProtocol.encodePhoto(fresh))]);
  mockApi.downloadPhoto.mockRejectedValue(Object.assign(Error(), { status: 410 }));
  messenger = launch(); await messenger.pollMessages(); await turn();
  expect(mockApi.ackPhoto.mock.calls).toEqual([['auth', d.transfer, d.proof]]);
  expect(await messenger.getPhotoData('peer', d.id)).toBe(jpeg);
  expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
});

// Stop immediately after persisting the mismatch, before cancellation can touch the jobs.
async function restartAfterMismatch() {
  const comparison = await messenger.compareIdentity('peer');
  const persist = mockWrite.getMockImplementation()!;
  mockWrite.mockImplementationOnce(async (name, value) => {
    expect(name).toBe('contacts');
    expect(value).toEqual([expect.objectContaining({ fingerprint: 'fp', trustRequired: true })]);
    await persist(name, value);
    throw Error('process stopped');
  });
  await expect(messenger.cancelIdentity(comparison)).rejects.toThrow('process stopped');
  messenger = launch(); // the session and relay still agree on peer-key
  mockApi.uploadPhoto.mockClear(); mockRelay.sendEnvelope.mockClear(); mockProtocol.sealPhoto.mockClear();
}

test.each([
  ['upload', 'poll'], ['post', 'poll'], ['upload', 'manual retry'], ['post', 'manual retry'],
])('recorded mismatch stops a cold %s on %s', async (phase, action) => {
  const endpoint = phase === 'upload' ? mockApi.uploadPhoto : mockRelay.sendEnvelope;
  endpoint.mockRejectedValueOnce(action === 'poll' ? Error('offline') : new mockRelay.ApiError(403, 'denied'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [row] = await messenger.getMessages('peer');
  await restartAfterMismatch();

  if (action === 'poll') await messenger.pollMessages();
  else await expect(messenger.retryMessage('peer', row.id)).rejects.toThrow(/retry/i);
  expect(mockApi.uploadPhoto).not.toHaveBeenCalled();
  expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  expect(mockProtocol.sealPhoto).not.toHaveBeenCalled();
  expect((await messenger.getMessages('peer'))[0]).toMatchObject({ id: row.id, photo: { state: 'cancelled' } });
});

test('recorded mismatch stops a cold superseded POST even with no outgoing job', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [row] = await messenger.getMessages('peer');
  await messenger.retryPhoto('peer', row.id);
  const transfer = (await messenger.getMessages('peer'))[0].photo!.transfer;
  mockApi.photoStatus.mockImplementation(async (_token, id) => id === transfer
    ? { ...queued, state: 'DELIVERED', receipt: 'proof-' + transfer } : queued);
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('offline'));
  messenger = launch(); await messenger.pollMessages();
  expect(mockDisk.get('photo_jobs_4_self')).toMatchObject({ out: [], pendingPosts: [{ transfer: row.photo!.transfer }] });

  await restartAfterMismatch();
  await messenger.pollMessages();
  expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  expect(mockApi.uploadPhoto).not.toHaveBeenCalled();
  expect(mockDisk.get('photo_jobs_4_self')).toMatchObject({ pendingPosts: [] });
});

test.each(['upload', 'post'] as const)('a restarted %s job stops on identity change; no stale automatic or manual resend', async phase => {
  (phase === 'upload' ? mockApi.uploadPhoto : mockRelay.sendEnvelope).mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [original] = await messenger.getMessages('peer');
  const moved = new mockRelay.ApiError(409, 'moved', { code: mockRelay.IDENTITY_CHANGED });
  mockRelay.fetchBundle.mockResolvedValue({ identityKey: 'new-key' });
  (phase === 'upload' ? mockApi.uploadPhoto : mockRelay.sendEnvelope).mockRejectedValueOnce(moved);
  messenger = launch(); await messenger.pollMessages();
  const [photo, notice] = await messenger.getMessages('peer');
  expect(photo).toMatchObject({ id: original.id, photo: { state: 'cancelled' } });
  expect(notice).toMatchObject({ kind: 'identity-changed', fingerprint: 'new-fp' });
  expect(mockSecure.has('session_peer')).toBe(false);
  const attempts = mockApi.uploadPhoto.mock.calls.length, posts = mockRelay.sendEnvelope.mock.calls.length;
  await expect(messenger.retryPhoto('peer', photo.id)).rejects.toThrow();
  messenger = launch(); await messenger.pollMessages();
  expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(attempts);
  expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(posts);
  expect(mockCrypto.mock.calls.filter(([op]) => op === 'initiate')).toHaveLength(0);
  expect((await messenger.getMessages('peer')).filter(m => m.kind)).toHaveLength(1);
});

test.each(['upload', 'commit', 'post', 'superseded'] as const)('legacy %s work without an original pin is never released or restored', async phase => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const key = 'photo_jobs_4_self';
  const index = mockDisk.get(key) as import('../src/service/PhotoJobs').Jobs;
  const [old] = index.out;
  Reflect.deleteProperty(old, 'recipientIdentityKey');
  Reflect.deleteProperty(old.envelope!, 'recipientIdentityKey');
  if (phase === 'superseded') {
    index.pendingPosts = [{ transfer: old.descriptor.transfer, envelope: old.envelope! }]; index.out = [];
  } else {
    old.phase = phase; if (phase === 'commit') old.session = 'stale-session';
  }
  mockSecure.set('session_peer', 'current-session');
  mockRelay.sendEnvelope.mockClear(); mockApi.uploadPhoto.mockClear();
  messenger = launch(); await messenger.pollMessages();
  expect(mockSecure.get('session_peer')).toBe('current-session');
  expect(mockApi.uploadPhoto).not.toHaveBeenCalled(); expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  expect(mockDisk.get(key)).toEqual({ incoming: [], out: [], pendingPosts: [] });
});

test('held literal text survives restart; neither old text nor uncertain photo POST follows a new key', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  mockRelay.sendEnvelope.mockRejectedValueOnce(new mockRelay.ApiError(423, 'moving', { code: mockRelay.TRANSFER_IN_PROGRESS }));
  await messenger.sendText('peer', 'control:literal');
  expect((await messenger.getMessages('peer')).at(-1)).toMatchObject({ pending: true });
  messenger = launch();
  const base = mockCrypto.getMockImplementation()!;
  mockCrypto.mockImplementation((op, args) => op === 'sessionPeer' && args.session === 'fresh session'
    ? { remoteIdentityKey: 'new-key', fingerprint: 'new-fp' } : op === 'ownFingerprint' ? 'self-fp' : op === 'initiate' ? { type: 'INITIAL', content: 'fresh text',
    session: 'fresh session', fingerprint: 'new-fp', remoteIdentityKey: 'new-key' } : base(op, args));
  mockRelay.fetchBundle.mockResolvedValue({ identityKey: 'new-key' });
  mockRelay.sendEnvelope.mockClear().mockRejectedValueOnce(new mockRelay.ApiError(409, 'moved', { code: mockRelay.IDENTITY_CHANGED }));
  await messenger.pollMessages();
  expect(mockRelay.sendEnvelope.mock.calls.map(([, e]) => e.recipientIdentityKey)).toEqual(['peer-key']);
  expect(mockCrypto).not.toHaveBeenCalledWith('initiate', expect.anything());
  await messenger.confirmIdentity(await messenger.compareIdentity('peer'));
  expect(mockRelay.sendEnvelope.mock.calls.map(([, e]) => [e.recipientIdentityKey, e.content])).toEqual([
    ['peer-key', 'ct-start+'], ['new-key', 'fresh text'],
  ]);
  expect(mockCrypto).toHaveBeenCalledWith('initiate', expect.objectContaining({ text: 'escaped:control:literal' }));
  const rows = await messenger.getMessages('peer');
  expect(rows.map(m => m.kind ?? m.text)).toEqual(['Photo', 'control:literal', 'identity-changed']);
  expect(rows[0].photo?.state).toBe('cancelled'); expect(rows[1].pending).toBeUndefined();
  expect(mockDisk.get('text_outbox_v1_4_self')).toEqual([]);
});

test('an authenticated new phone invalidates a suspended download and superseded POSTs, without a second notice on replay', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('uncertain'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const [sent] = await messenger.getMessages('peer');
  await messenger.retryPhoto('peer', sent.id);
  const orig = descriptor(); let finish!: () => void;
  mockApi.downloadPhoto.mockImplementationOnce(() => new Promise(r => { finish = () => r(new Uint8Array([42])); }));
  mockRelay.sendEnvelope.mockRejectedValueOnce(Error('still offline'));
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(orig))]);
  await messenger.pollMessages(); await until(() => !!finish);
  mockSecure.set('crossed_peer', 'secondary'); mockSecure.set('sessionold_peer_0', 'archived');
  mockRelay.pendingSenderIdentity.mockResolvedValue({ identityKey: 'new-key' });
  const base = mockCrypto.getMockImplementation()!;
  mockCrypto.mockImplementation((op, args) => {
    if (op === 'decrypt') return null;
    if (op === 'respond') return { fingerprint: 'new-fp', session: 'new-session', text: 'new phone' };
    return base(op, args);
  });
  const incoming = { ...envelope(2, 'replacement'), type: 'INITIAL' };
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([incoming]); await messenger.pollMessages();
  finish(); await turn();
  expect(mockApi.ackPhoto).not.toHaveBeenCalled();
  expect(await messenger.getPhotoData('peer', orig.id)).toBeNull();
  expect(mockSecure.has('crossed_peer') || mockSecure.has('sessionold_peer_0')).toBe(false);
  expect(mockSecure.get('session_peer')).toBe('new-session');
  expect(mockDisk.get('photo_jobs_4_self')).toEqual({ incoming: [], out: [], pendingPosts: [] });
  messenger = launch(); mockRelay.pendingEnvelopes.mockResolvedValueOnce([incoming]); await messenger.pollMessages();
  const rows = await messenger.getMessages('peer');
  expect(rows.map(m => m.kind ?? m.text)).toEqual(['Photo', 'Photo', 'identity-changed', 'new phone']);
  expect(rows[2].fingerprint).toBe('new-fp');
});

test('flushing held texts leaves the durable queue intact while the first POST is in flight', async () => {
  const moving = new mockRelay.ApiError(423, 'moving', { code: mockRelay.TRANSFER_IN_PROGRESS });
  for (const text of ['first', 'second']) {
    mockRelay.sendEnvelope.mockRejectedValueOnce(moving); await messenger.sendText('peer', text);
  }
  let release!: () => void;
  mockRelay.sendEnvelope.mockImplementationOnce(() => new Promise<void>(r => { release = r; }));
  messenger = launch(); const flushing = messenger.pollMessages(); await until(() => !!release);
  try { expect(mockDisk.get('text_outbox_v1_4_self')).toEqual(['ct-start', 'ct-start+'].map(content =>
    expect.objectContaining({ envelope: expect.objectContaining({ content }) }))); }
  finally { release(); await flushing; }
  expect(mockDisk.get('text_outbox_v1_4_self')).toEqual([]);
});

test('a stale secondary session cannot roll back a contact pin or resurrect photo jobs', async () => {
  mockDisk.set('contacts', [{ userId: 'peer', name: 'Peer', fingerprint: 'new-fp', lastMessage: '', updatedAt: 1, unread: 0 }]);
  mockSecure.set('session_peer', 'new-session'); mockSecure.set('crossed_peer', 'old-session');
  const base = mockCrypto.getMockImplementation()!;
  mockCrypto.mockImplementation((op, args) => {
    if (op === 'decrypt' && args.session === 'new-session') return null;
    return base(op, args);
  });
  mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(descriptor()))]);
  await messenger.pollMessages(); await turn();
  expect(mockSecure.get('session_peer')).toBe('new-session');
  expect((await messenger.getContacts())[0].fingerprint).toBe('new-fp');
  expect(await messenger.getMessages('peer')).toEqual([]);
  expect(mockApi.downloadPhoto).not.toHaveBeenCalled(); expect(mockRelay.acknowledge).not.toHaveBeenCalled();
});

test('temporary transfer lock on a descriptor keeps the exact pinned POST for a cold-launch retry', async () => {
  mockRelay.sendEnvelope.mockRejectedValueOnce(new mockRelay.ApiError(423, 'moving', { code: mockRelay.TRANSFER_IN_PROGRESS }));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  const request = mockRelay.sendEnvelope.mock.calls[0][1];
  expect(request.recipientIdentityKey).toBe('peer-key');
  messenger = launch(); await messenger.pollMessages();
  expect(mockRelay.sendEnvelope).toHaveBeenLastCalledWith('auth', request, { photoTransferId: mockApi.uploadPhoto.mock.calls[0][2] });
  expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
  expect((await messenger.getMessages('peer')).map(m => m.photo?.state)).toEqual(['queued']);
});

test('if the session is lost between upload and descriptor preparation, do not encrypt the old file key for a new bundle', async () => {
  mockApi.uploadPhoto.mockRejectedValueOnce(Error('offline'));
  await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();
  mockSecure.delete('session_peer'); mockRelay.fetchBundle.mockResolvedValue({ identityKey: 'new-key' });
  messenger = launch(); await messenger.pollMessages();
  expect(mockCrypto.mock.calls.filter(([op]) => op === 'initiate')).toHaveLength(0);
  expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  expect((await messenger.getMessages('peer')).map(m => m.kind ?? m.photo?.state)).toEqual(['cancelled', 'identity-changed']);
});
describe('photo delivery denied', () => {
  const denied = () => new mockRelay.ApiError(403, 'Forbidden');
  const guidance = /ask .*allow .*profile/i;

  async function restartAndPoll() {
    messenger = launch();
    await messenger.pollMessages();
  }

  async function rejectDescriptor(error: Error) {
    mockRelay.sendEnvelope.mockRejectedValueOnce(error);
    const feedback = error instanceof mockRelay.ApiError ? guidance : /could not send photo/i;
    await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow(feedback);
    const [photo] = await messenger.getMessages('peer');
    return photo;
  }

  test('a denied blob upload spends no chain position and waits for an explicit retry after regrant', async () => {
    mockSecure.delete('session_peer');
    mockApi.uploadPhoto.mockRejectedValueOnce(denied());
    await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow(guidance);
    const [photo] = await messenger.getMessages('peer'); expect(photo.photo?.state).toBe('permissionRequired');
    await restartAndPoll(); expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled(); expect(mockSecure.has('session_peer')).toBe(false);
    await messenger.retryPhoto('peer', photo.id);
    expect(mockRelay.sendEnvelope.mock.calls[0][1].type).toBe('INITIAL');
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('queued');
  });

  test('retry reuses the denied RATCHET envelope even after an independent send advances the session', async () => {
    const photo = await rejectDescriptor(denied());
    const envelope = mockRelay.sendEnvelope.mock.calls[0][1];
    expect(envelope).toMatchObject({ type: 'RATCHET', recipientIdentityKey: 'peer-key' });
    messenger = launch(); await messenger.sendText('peer', 'after regrant');
    expect(mockSecure.get('session_peer')).toBe('start++');
    await messenger.retryPhoto('peer', photo.id);
    expect(mockRelay.sendEnvelope).toHaveBeenNthCalledWith(3, 'auth', envelope, { photoTransferId: photo.photo!.transfer });
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(2);
    expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(mockSecure.get('session_peer')).toBe('start++');
  });

  test('an expired blocked blob is replaced, not posted, on explicit retry after regrant', async () => {
    const photo = await rejectDescriptor(denied());
    mockApi.photoStatus.mockResolvedValue({ ...queued, state: 'EXPIRED' });
    await messenger.sendText('peer', 'after regrant'); await messenger.retryPhoto('peer', photo.id);
    const [retried] = await messenger.getMessages('peer');
    expect(retried.id).toBe(photo.id); expect(retried.photo?.transfer).not.toBe(photo.photo?.transfer);
    expect(mockApi.uploadPhoto).toHaveBeenCalledTimes(2); expect(mockSecure.get('session_peer')).toBe('start+++');
    await restartAndPoll(); expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(3);
  });

  test('403 stops a superseded, uncertain envelope retry without deleting or rewinding the current session', async () => {
    const photo = await rejectDescriptor(Error('lost response'));
    await messenger.retryPhoto('peer', photo.id);
    mockRelay.sendEnvelope.mockRejectedValueOnce(denied());
    await restartAndPoll();
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(3);
    await restartAndPoll(); expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(3);
    await messenger.sendText('peer', 'after'); expect(mockSecure.get('session_peer')).toBe('start+++');
  });

  test('if the failed bubble write is lost, polling restores a retryable bubble without another POST', async () => {
    const row = await rejectDescriptor(denied());
    // Cold-launch snapshot between the durable pause and the subsequent chat-file write.
    mockDisk.set('chat_peer', [{ ...row, photo: { ...row.photo, state: 'uploading' } }]);
    await restartAndPoll();
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('permissionRequired');
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(1);
  });

  test('a paused POST reconciles a late receipt for an earlier uncertain acceptance, never an unverified one', async () => {
    const row = await rejectDescriptor(Error('response lost'));
    mockRelay.sendEnvelope.mockRejectedValueOnce(denied());
    await restartAndPoll();
    mockApi.photoStatus.mockResolvedValue({ ...queued, state: 'DELIVERED', receipt: 'wrong' });
    await restartAndPoll();
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('permissionRequired');
    mockApi.photoStatus.mockResolvedValue({ ...queued, state: 'DELIVERED', receipt: 'proof-' + row.photo!.transfer });
    await restartAndPoll();
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(2);
  });

  test('a late proof for the superseded photo must not schedule its denied replacement for replay', async () => {
    const first = await rejectDescriptor(Error('response lost'));
    mockRelay.sendEnvelope.mockRejectedValueOnce(denied()); await expect(messenger.retryPhoto('peer', first.id)).rejects.toThrow(guidance);
    mockApi.photoStatus.mockImplementation(async (_token, transfer) => transfer === first.photo?.transfer
      ? { ...queued, state: 'DELIVERED', receipt: 'proof-' + first.photo!.transfer } : queued);
    messenger = launch(); await messenger.retryPhoto('peer', first.id);
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('delivered');
    mockRelay.sendEnvelope.mockClear(); await messenger.pollMessages(); expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  });

  test('a 403 fetching a photo prekey explains how to request delivery without uploading anything', async () => {
    mockSecure.delete('session_peer');
    mockRelay.fetchBundle.mockRejectedValueOnce(denied());
    await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow(guidance);
    expect(mockApi.uploadPhoto).not.toHaveBeenCalled(); expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
  });
});

describe('photo captions', () => {
  test('sends and receives a captioned photo with Photo text, caption field, and Photo: preview', async () => {
    await messenger.sendPhoto('peer', jpeg, '  Sunset  ');
    const [sent] = await messenger.getMessages('peer');
    expect(sent).toMatchObject({ isSent: true, text: 'Photo', caption: 'Sunset', photo: { state: 'queued' } });
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo: Sunset');
    const sentDesc = mockProtocol.decodePhoto(mockCrypto.mock.calls.find(([op]) => op === 'encrypt')![1].text);
    expect(sentDesc.caption).toBe('Sunset');

    const incoming = { ...descriptor('captioned-in'), id: 'captioned-in-id', caption: 'From peer' };
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(incoming))]);
    await messenger.pollMessages();
    await turn();
    const received = (await messenger.getMessages('peer')).find(m => m.id === 'captioned-in-id')!;
    expect(received).toMatchObject({ isSent: false, text: 'Photo', caption: 'From peer', photo: { state: 'delivered' } });
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo: From peer');
  });

  test('omits empty/whitespace captions and rejects oversize captions before uploading', async () => {
    await messenger.sendPhoto('peer', jpeg, '   ');
    const [m] = await messenger.getMessages('peer');
    expect(m.text).toBe('Photo');
    expect(m.caption).toBeUndefined();
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo');
    const d = mockProtocol.decodePhoto(mockCrypto.mock.calls.find(([op]) => op === 'encrypt')![1].text);
    expect('caption' in d).toBe(false);

    mockApi.uploadPhoto.mockClear();
    await expect(messenger.sendPhoto('peer', jpeg, 'a'.repeat(501))).rejects.toThrow(/500/);
    expect(mockApi.uploadPhoto).not.toHaveBeenCalled();
  });

  test('retry preserves caption on a fresh transfer', async () => {
    mockApi.uploadPhoto.mockResolvedValueOnce({ ...queued, state: 'EXPIRED' });
    await messenger.sendPhoto('peer', jpeg, 'Keep me');
    const [first] = await messenger.getMessages('peer');
    expect(first.photo?.state).toBe('expired');
    await messenger.retryPhoto('peer', first.id);
    const [retried] = await messenger.getMessages('peer');
    expect(retried).toMatchObject({ id: first.id, text: 'Photo', caption: 'Keep me', photo: { state: 'queued' } });
    const encryptCalls = mockCrypto.mock.calls.filter(([op]) => op === 'encrypt');
    expect(mockProtocol.decodePhoto(encryptCalls.at(-1)![1].text).caption).toBe('Keep me');
  });

  test('offline photo queue preserves caption across cold restart and flush', async () => {
    await messenger.sendPhoto('peer', jpeg, 'Queued sunset', { queueOffline: true });
    const [before] = await messenger.getMessages('peer');
    expect(before).toMatchObject({ isSent: true, text: 'Photo', caption: 'Queued sunset', photo: { state: 'queuedOffline' } });
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo: Queued sunset');
    expect(mockApi.uploadPhoto).not.toHaveBeenCalled();

    messenger = launch();
    await messenger.pollMessages();
    const [after] = await messenger.getMessages('peer');
    expect(after).toMatchObject({ id: before.id, text: 'Photo', caption: 'Queued sunset', photo: { state: 'queued' } });
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo: Queued sunset');
    const d = mockProtocol.decodePhoto(mockCrypto.mock.calls.find(([op]) => op === 'encrypt')![1].text);
    expect(d.caption).toBe('Queued sunset');
  });

  test('deleteMessage recomputes contact lastMessage with photoPreview', async () => {
    await messenger.sendPhoto('peer', jpeg, 'First caption');
    await messenger.sendPhoto('peer', jpeg);
    await messenger.sendText('peer', 'Latest');
    const [firstPhoto, secondPhoto, latestText] = await messenger.getMessages('peer');
    expect((await messenger.getContacts())[0].lastMessage).toBe('Latest');

    await messenger.deleteMessage('peer', latestText.id);
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo');

    await messenger.deleteMessage('peer', secondPhoto.id);
    expect((await messenger.getContacts())[0].lastMessage).toBe('Photo: First caption');

    await messenger.deleteMessage('peer', firstPhoto.id);
    expect((await messenger.getContacts())[0].lastMessage).toBe('');
  });

  test('captionless replacement attempt clears stale undelivered caption', async () => {
    const first = { ...descriptor('replace-1'), id: 'replace-id', expiresAt, caption: 'Old caption' };
    mockApi.downloadPhoto.mockRejectedValueOnce(new Error('offline'));
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(1, mockProtocol.encodePhoto(first))]);
    await messenger.pollMessages();
    await turn();
    const [initial] = await messenger.getMessages('peer');
    expect(initial).toMatchObject({ id: 'replace-id', caption: 'Old caption', photo: { state: 'waiting', transfer: 'replace-1' } });

    const replacement = { ...descriptor('replace-2'), id: 'replace-id', expiresAt: expiresAt + 1000 };
    mockRelay.pendingEnvelopes.mockResolvedValueOnce([envelope(2, mockProtocol.encodePhoto(replacement))]);
    await messenger.pollMessages();
    await turn();
    const [updated] = await messenger.getMessages('peer');
    expect(updated).toMatchObject({ id: 'replace-id', photo: { state: 'delivered', transfer: 'replace-2' } });
    expect('caption' in updated).toBe(false);
    expect(updated.caption).toBeUndefined();
  });

  test('ChatFiles.matches compares caption strictly including undefined', () => {
    const { matches } = require('../src/service/ChatFiles') as typeof import('../src/service/ChatFiles');
    const base = { ...descriptor('match-1'), id: 'match-id', expiresAt };
    const withCaption = { ...base, caption: 'Hello' };
    const otherCaption = { ...base, caption: 'World' };
    expect(matches({ jpeg, attempt: base }, base)).toBe(true);
    expect(matches({ jpeg, attempt: withCaption }, withCaption)).toBe(true);
    expect(matches({ jpeg, attempt: withCaption }, otherCaption)).toBe(false);
    expect(matches({ jpeg, attempt: withCaption }, base)).toBe(false);
    expect(matches({ jpeg, attempt: base }, withCaption)).toBe(false);
  });
});
