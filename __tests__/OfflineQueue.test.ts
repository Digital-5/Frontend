import type { PhotoDescriptor } from '../src/service/PhotoProtocol';
import { scope } from '../src/service/PhotoJobs';

// Fresh Messenger module per launch; only mockDisk (LocalStore) and mockSecure (StoreKeys) survive restarts.
const mockDisk = new Map<string, unknown>();
const mockSecure = new Map<string, string>();
const mockCache = new Map<string, unknown>();
let mockRelayUrl = 'https://relay-a.test';

const mockWrite = jest.fn(async (name: string, value: unknown) => {
  mockCache.set(name, value);
  mockDisk.set(name, JSON.parse(JSON.stringify(value)));
});
const mockWipe = jest.fn(async () => {
  mockCache.clear();
  mockDisk.clear();
});
const mockSave = jest.fn(async (name: string, value: string) => { mockSecure.set(name, value); });
const mockDelete = jest.fn(async (name: string) => { mockSecure.delete(name); });

const mockPhotoApi = {
  enablePhotos: jest.fn(),
  uploadPhoto: jest.fn(),
  photoStatus: jest.fn(),
  downloadPhoto: jest.fn(),
  ackPhoto: jest.fn(),
};
const mockRelay = {
  ...jest.requireActual<typeof import('../src/service/api')>('../src/service/api'),
  textReplaySupported: jest.fn(async () => true),
  pendingEnvelopes: jest.fn(),
  sendEnvelope: jest.fn(),
  acknowledge: jest.fn(),
  fetchBundle: jest.fn(),
  pendingSenderIdentity: jest.fn(),
  getInboxProtection: jest.fn(async () => false),
  setDeliveryGrant: jest.fn(async () => undefined),
  blockDeliveryRequest: jest.fn(async () => undefined),
  transferChallenge: jest.fn(),
  cancelTransfer: jest.fn(async () => undefined),
};
const mockCrypto = jest.fn();

let mockSeq = 0;
const mockProtocol = {
  PHOTO_PREFIX: 'control:',
  newPhotoId: () => `id-${++mockSeq}`,
  validatePhotoBase64: jest.fn(),
  sealPhoto: jest.fn(),
  openPhoto: jest.fn(),
  encodePhoto: (d: PhotoDescriptor) => 'control:' + JSON.stringify(d),
  decodePhoto: (text: string) => (text.startsWith('control:') ? JSON.parse(text.slice(8)) : null),
  escapePhotoText: (text: string) => (text.startsWith('control:') ? 'escaped:' + text : text),
  unescapePhotoText: (text: string) => text.replace(/^escaped:/, ''),
};

jest.mock('../src/service/PhotoProtocol', () => mockProtocol);
jest.mock('../src/service/PhotoApi', () => mockPhotoApi);
jest.mock('../src/crypto/engine', () => ({ call: mockCrypto }));
jest.mock('../src/service/api', () => mockRelay);
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => mockRelayUrl }));
jest.mock('../src/service/StoreKeys', () => ({
  getValue: async (name: string) => mockSecure.get(name) ?? null,
  saveValue: mockSave,
  deleteValue: mockDelete,
}));
jest.mock('../src/service/LocalStore', () => ({
  read: async (name: string, fallback: unknown) => {
    if (!mockCache.has(name)) {
      const stored = mockDisk.get(name);
      mockCache.set(name, stored === undefined ? fallback : JSON.parse(JSON.stringify(stored)));
    }
    return mockCache.get(name);
  },
  peek: (name: string) => mockCache.get(name),
  write: mockWrite,
  wipe: mockWipe,
}));

function launch(): {
  messenger: typeof import('../src/service/Messenger');
  offlineQueue: typeof import('../src/service/OfflineQueue');
} {
  mockCache.clear();
  jest.resetModules();
  return {
    messenger: require('../src/service/Messenger'),
    offlineQueue: require('../src/service/OfflineQueue'),
  };
}

const expiresAt = 1900000000000;
const serverQueued = { expiresAt, state: 'QUEUED', receipt: null };
const jpeg = 'fixtureJpegData';
const queueDiskKey = (self = 'self') => `offline_queue_v1_${scope(self)}`;
const textOutboxKey = (self = 'self') => `text_outbox_v1_${scope(self)}`;
const photoJobsKey = (self = 'self') => `photo_jobs_${scope(self)}`;

let messenger: typeof import('../src/service/Messenger');
let offlineQueue: typeof import('../src/service/OfflineQueue');
let envelopeIdSeq = 100;

beforeEach(() => {
  jest.clearAllMocks();
  Object.values(mockPhotoApi).forEach((fn) => fn.mockReset());
  mockRelay.textReplaySupported.mockReset().mockResolvedValue(true);
  mockRelay.sendEnvelope.mockReset().mockImplementation(async () => ({ id: ++envelopeIdSeq }));
  mockRelay.acknowledge.mockReset().mockResolvedValue(undefined);
  mockRelay.pendingEnvelopes.mockReset().mockResolvedValue([]);
  mockRelay.fetchBundle.mockReset().mockImplementation(async (_token: string, peer: string) => ({
    identityKey: `${peer}-key`,
  }));
  mockRelay.pendingSenderIdentity.mockReset().mockResolvedValue({ identityKey: 'peer-key' });
  mockRelay.blockDeliveryRequest.mockReset().mockResolvedValue(undefined);
  mockRelay.transferChallenge.mockReset().mockResolvedValue({
    transferId: 'tr-move-1',
    nonce: 'nonce-1',
    expiresAt: 1900000000000,
  });
  mockRelay.cancelTransfer.mockReset().mockResolvedValue(undefined);
  mockPhotoApi.enablePhotos.mockResolvedValue(undefined);
  mockPhotoApi.uploadPhoto.mockResolvedValue(serverQueued);
  mockPhotoApi.photoStatus.mockResolvedValue(serverQueued);
  mockProtocol.validatePhotoBase64.mockReset();
  mockProtocol.sealPhoto.mockImplementation((_jpeg: string, _id: string, transfer: string) => ({
    ciphertext: new Uint8Array([42, mockSeq]),
    key: 'key-' + transfer,
    proof: 'proof-' + transfer,
    receiptHash: 'hash-' + transfer,
  }));

  mockDisk.clear();
  mockSecure.clear();
  mockCache.clear();
  mockSeq = 0;
  envelopeIdSeq = 100;
  mockRelayUrl = 'https://relay-a.test';

  mockSecure.set('account', JSON.stringify({ userId: 'self', username: 'alice' }));
  mockSecure.set('identity', 'identity-a');
  mockSecure.set('session_peer', 'session-peer-0');
  mockDisk.set('contacts', [
    { userId: 'peer', name: 'Bob', username: 'bob', fingerprint: 'fp-peer', lastMessage: '', updatedAt: 1, unread: 0 },
  ]);

  mockCrypto.mockImplementation(async (op: string, args: Record<string, unknown>) => {
    if (op === 'authToken') return 'auth';
    if (op === 'ownFingerprint') return 'self-fp';
    if (op === 'safetyNumber') return '11111 22222 33333 44444 55555 66666 77777 88888 99999 00000 12345 67890';
    if (op === 'safetyNumberQr') return `D5:sn:1:self:${args.remoteIdentityKey}`;
    if (op === 'bundlePeer') {
      const key = String(args.identityKey);
      const fp = key === 'peer-key' ? 'fp-peer' : key === 'peer-new-key' ? 'fp-peer-new' : `fp-${key}`;
      return { remoteIdentityKey: key, fingerprint: fp };
    }
    if (op === 'sessionPeer') {
      const session = String(args.session);
      if (session.startsWith('session-init-')) {
        const key = session.slice('session-init-'.length).replace(/\++$/, '');
        const fp = key === 'peer-key' ? 'fp-peer' : `fp-${key}`;
        return { remoteIdentityKey: key, pending: false, fingerprint: fp };
      }
      if (session.startsWith('session-bob2')) return { remoteIdentityKey: 'bob2-key', pending: false, fingerprint: 'fp-bob2' };
      return { remoteIdentityKey: 'peer-key', pending: false, fingerprint: 'fp-peer' };
    }
    if (op === 'encrypt') {
      const session = String(args.session);
      if (session.startsWith('session-init-')) {
        const key = session.slice('session-init-'.length).replace(/\++$/, '');
        const fp = key === 'peer-key' ? 'fp-peer' : `fp-${key}`;
        return {
          type: 'RATCHET',
          content: `ct:${args.text}`,
          session: `${session}+`,
          fingerprint: fp,
          remoteIdentityKey: key,
        };
      }
      const isBob2 = session.startsWith('session-bob2');
      return {
        type: 'RATCHET',
        content: `ct:${args.text}`,
        session: `${session}+`,
        fingerprint: isBob2 ? 'fp-bob2' : 'fp-peer',
        remoteIdentityKey: isBob2 ? 'bob2-key' : 'peer-key',
      };
    }
    if (op === 'initiate') {
      const bundle = args.bundle as { identityKey: string };
      const fp = bundle.identityKey === 'peer-key' ? 'fp-peer' : `fp-${bundle.identityKey}`;
      return {
        type: 'INITIAL',
        content: `init:${args.text}`,
        session: `session-init-${bundle.identityKey}`,
        fingerprint: fp,
        remoteIdentityKey: bundle.identityKey,
      };
    }
    throw new Error(`unexpected crypto op: ${op}`);
  });

  ({ messenger, offlineQueue } = launch());
});

describe('OfflineQueue — queuing, cold restart, and FIFO flush', () => {
  test('queues text offline for both existing session and first-contact peer without touching network or crypto', async () => {
    const queueChanges = jest.fn();
    const unsub = messenger.onQueueChange(queueChanges);

    await messenger.sendText('peer', 'hello offline', undefined, { queueOffline: true });
    await messenger.sendText('stranger', 'first contact offline', undefined, { queueOffline: true });

    expect(mockRelay.fetchBundle).not.toHaveBeenCalled();
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockCrypto).not.toHaveBeenCalled();
    expect(queueChanges).toHaveBeenCalledTimes(2);
    expect(await messenger.hasPendingQueue()).toBe(true);

    const [peerMsg] = await messenger.getMessages('peer');
    const [strangerMsg] = await messenger.getMessages('stranger');
    expect(peerMsg).toMatchObject({ text: 'hello offline', isSent: true, pending: true, queued: true });
    expect(strangerMsg).toMatchObject({ text: 'first contact offline', isSent: true, pending: true, queued: true });

    const stored = await offlineQueue.readQueue('self');
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({ kind: 'text', peer: 'peer', relay: mockRelayUrl, expectedFingerprint: 'fp-peer' });
    expect(stored[1]).toMatchObject({ kind: 'text', peer: 'stranger', relay: mockRelayUrl });
    expect(stored[1].expectedFingerprint).toBeUndefined();

    // Flush both on reconnect: existing session uses encrypt, first-contact runs fetchBundle + initiate.
    await messenger.pollMessages();
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect(mockRelay.fetchBundle).toHaveBeenCalledWith('auth', 'stranger', 1);
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(2);
    expect((await messenger.getMessages('peer'))[0]).toMatchObject({
      text: 'hello offline', pending: undefined, queued: undefined, wireId: '101',
    });
    expect((await messenger.getMessages('stranger'))[0]).toMatchObject({
      text: 'first contact offline', pending: undefined, queued: undefined, wireId: '102',
    });
    unsub();
  });

  test('queues photo offline, persists display JPEG and contact preview, and flushes in-place on reconnect', async () => {
    const queueChanges = jest.fn();
    messenger.onQueueChange(queueChanges);

    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });

    expect(mockRelay.fetchBundle).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockCrypto).not.toHaveBeenCalled();
    expect(queueChanges).toHaveBeenCalledTimes(1);

    const [before] = await messenger.getMessages('peer');
    expect(before).toMatchObject({
      isSent: true,
      text: 'Photo',
      photo: { state: 'queuedOffline', transfer: '' },
    });
    expect(await messenger.getPhotoData('peer', before.id)).toBe(jpeg);
    expect((await messenger.getContacts()).find((c) => c.userId === 'peer')?.lastMessage).toBe('Photo');

    await messenger.pollMessages();

    expect(await messenger.hasPendingQueue()).toBe(false);
    const messages = await messenger.getMessages('peer');
    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe(before.id);
    expect(messages[0].timestamp).toBe(before.timestamp);
    expect(messages[0].photo).toMatchObject({ state: 'queued', expiresAt });
    expect(messages[0].photo?.transfer).not.toBe('');
    expect(mockPhotoApi.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(1);
  });

  test('persists queued text and photo across cold restart without failInterruptedSends marking delivery uncertain', async () => {
    await messenger.sendText('peer', 'survives restart', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });

    // Simulate cold app restart
    ({ messenger, offlineQueue } = launch());

    // Calling getMessages triggers failInterruptedSends
    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'survives restart', pending: true, queued: true });
    expect(msgs[0].textOutcome).toBeUndefined();
    expect(msgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'queuedOffline', transfer: '' } });
    expect(await messenger.hasPendingQueue()).toBe(true);

    // Reconnect flushes both in order
    await messenger.pollMessages();
    const after = await messenger.getMessages('peer');
    expect(after[0]).toMatchObject({ text: 'survives restart', pending: undefined, queued: undefined, wireId: '101' });
    expect(after[1]).toMatchObject({ text: 'Photo', photo: { state: 'queued', expiresAt } });
    expect(await messenger.hasPendingQueue()).toBe(false);
  });

  test('resolves replyTo wireId across queued messages in FIFO order and blocks only the failing peer on transient errors', async () => {
    mockSecure.set('session_bob2', 'session-bob2-0');
    mockDisk.set('contacts', [
      { userId: 'bob2', name: 'Bob2', username: 'bob2', fingerprint: 'fp-bob2', lastMessage: '', updatedAt: 1, unread: 0 },
    ]);

    // Peer 'newpeer' has no session (needs fetchBundle); peer 'bob2' has an existing session.
    await messenger.sendText('newpeer', 'first to newpeer', undefined, { queueOffline: true });
    const [firstNew] = await messenger.getMessages('newpeer');
    await messenger.sendText(
      'newpeer',
      'reply to first',
      { id: firstNew.id, owner: 'self', author: 'alice', snippet: 'first to newpeer' },
      { queueOffline: true },
    );
    await messenger.sendText('bob2', 'unrelated peer', undefined, { queueOffline: true });

    // Transient 503 for newpeer's bundle must keep newpeer's M1+M2 queued in order while bob2 flushes!
    mockRelay.fetchBundle.mockRejectedValueOnce(new mockRelay.ApiError(503, 'Service unavailable'));

    await messenger.pollMessages();

    // bob2 flushed cleanly
    expect((await messenger.getMessages('bob2'))[0]).toMatchObject({
      text: 'unrelated peer', pending: undefined, queued: undefined, wireId: '101',
    });
    // newpeer stayed queued and M2 was never attempted
    const newPeerPending = await messenger.getMessages('newpeer');
    expect(newPeerPending[0]).toMatchObject({ text: 'first to newpeer', pending: true, queued: true });
    expect(newPeerPending[1]).toMatchObject({ text: 'reply to first', pending: true, queued: true });
    expect(mockRelay.fetchBundle).toHaveBeenCalledTimes(1);

    // Next poll succeeds: M1 gets wireId '102', then M2 resolves replyTo.id -> '102' before encrypting!
    await messenger.pollMessages();

    expect(await messenger.hasPendingQueue()).toBe(false);
    const flushed = await messenger.getMessages('newpeer');
    expect(flushed[0]).toMatchObject({ text: 'first to newpeer', wireId: '102', pending: undefined, queued: undefined });
    expect(flushed[1]).toMatchObject({
      text: 'reply to first',
      wireId: '103',
      pending: undefined,
      queued: undefined,
      replyTo: expect.objectContaining({ id: '102' }),
    });
    const encryptCalls = mockCrypto.mock.calls.filter(([op]) => op === 'encrypt');
    const wireText = String(encryptCalls.at(-1)?.[1]?.text);
    expect(wireText).toContain('"i":"102"');
    expect(wireText).not.toContain(firstNew.id);
  });

  test('does not double-encrypt if TextOutbox already staged M1 before a mid-flush network drop', async () => {
    await messenger.sendText('peer', 'msg-1', undefined, { queueOffline: true });
    await messenger.sendText('peer', 'msg-2', undefined, { queueOffline: true });

    // M1 stages into TextOutbox, then sendEnvelope fails transiently
    mockRelay.sendEnvelope.mockRejectedValueOnce(new mockRelay.ApiError(0, 'connection dropped'));

    await messenger.pollMessages();

    // M1 moved to TextOutbox (removed from OfflineQueue); M2 stayed queued behind M1
    expect(await offlineQueue.readQueue('self')).toHaveLength(1);
    expect((await offlineQueue.readQueue('self'))[0]).toMatchObject({ text: 'msg-2' });
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt')).toHaveLength(1);

    // Cold restart + reconnect: M1 replays exact staged envelope from TextOutbox, then M2 encrypts once and sends
    mockCrypto.mockClear();
    ({ messenger, offlineQueue } = launch());
    await messenger.pollMessages();

    const encryptCalls = mockCrypto.mock.calls.filter(([op]) => op === 'encrypt');
    // Only msg-2 was encrypted after restart; msg-1 was replayed from TextOutbox!
    expect(encryptCalls).toHaveLength(1);
    expect(encryptCalls[0][1].text).toBe('msg-2');
    expect(await messenger.hasPendingQueue()).toBe(false);

    const msgs = await messenger.getMessages('peer');
    expect(msgs.map((m) => [m.text, m.pending, m.queued])).toEqual([
      ['msg-1', undefined, undefined],
      ['msg-2', undefined, undefined],
    ]);
  });

  test('resetRetryBackoff clears deferred photo retries so pollMessages retries immediately on reconnect', async () => {
    mockPhotoApi.uploadPhoto.mockRejectedValueOnce(new mockRelay.ApiError(0, 'offline'));
    await expect(messenger.sendPhoto('peer', jpeg)).rejects.toThrow();

    // Without resetRetryBackoff, the 10s deferral skips upload on immediate poll
    await messenger.pollMessages();
    expect(mockPhotoApi.uploadPhoto).toHaveBeenCalledTimes(1);

    // After resetRetryBackoff, pollMessages retries immediately
    messenger.resetRetryBackoff();
    await messenger.pollMessages();
    expect(mockPhotoApi.uploadPhoto).toHaveBeenCalledTimes(2);
    expect((await messenger.getMessages('peer'))[0].photo?.state).toBe('queued');
  });
});

describe('OfflineQueue — local cancellation, identity barrier, and terminal errors', () => {
  test('deleteMessage, clearChat, deleteChat, and forgetMovedAccount cancel queued items and wipe photo media', async () => {
    const queueChanges = jest.fn();
    messenger.onQueueChange(queueChanges);

    await messenger.sendText('peer', 'delete-me', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [txt, pic] = await messenger.getMessages('peer');

    await messenger.deleteMessage('peer', txt.id);
    await messenger.deleteMessage('peer', pic.id);
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();

    // clearChat clears peer's queue without touching another peer
    await messenger.sendText('peer', 'clear-me', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic2] = await messenger.getMessages('peer');
    await messenger.sendText('other', 'keep-me', undefined, { queueOffline: true });
    await messenger.clearChat('peer');
    expect(await messenger.getPhotoData('peer', pic2.id)).toBeNull();
    expect((await offlineQueue.readQueue('self')).map((i) => i.peer)).toEqual(['other']);

    // deleteChat clears other's queue
    await messenger.deleteChat('other');
    expect(await messenger.hasPendingQueue()).toBe(false);

    // forgetMovedAccount wipes OfflineQueue and notifies subscribers
    await messenger.sendText('peer', 'wiped-on-move', undefined, { queueOffline: true });
    expect(await messenger.hasPendingQueue()).toBe(true);
    const beforeCalls = queueChanges.mock.calls.length;
    await messenger.forgetMovedAccount();
    expect(queueChanges.mock.calls.length).toBeGreaterThan(beforeCalls);
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect(mockDisk.has(queueDiskKey())).toBe(false);
  });

  test('identity change (trustRequired / IDENTITY_CHANGED) holds queued texts, cancels queued photos, and wipes photo media', async () => {
    await messenger.sendText('peer', 'first', undefined, { queueOffline: true });
    await messenger.sendText('peer', 'second', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, , pic] = await messenger.getMessages('peer');

    mockRelay.sendEnvelope.mockRejectedValueOnce(
      new mockRelay.ApiError(409, 'moved', { code: mockRelay.IDENTITY_CHANGED }),
    );
    mockRelay.fetchBundle.mockResolvedValueOnce({ identityKey: 'peer-new-key' });

    await messenger.pollMessages();

    expect(await messenger.hasPendingQueue()).toBe(false);
    expect(mockRelay.sendEnvelope).toHaveBeenCalledTimes(1);
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();

    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'first', held: true, pending: undefined, queued: undefined });
    expect(msgs[1]).toMatchObject({ text: 'second', held: true, pending: undefined, queued: undefined });
    expect(msgs[2]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();

    // New offline sends while trustRequired is active: text becomes held (never queued), photo refuses cleanly
    await messenger.sendText('peer', 'while-held', undefined, { queueOffline: true });
    expect((await messenger.getMessages('peer')).at(-1)).toMatchObject({ text: 'while-held', held: true, queued: undefined });
    await expect(messenger.sendPhoto('peer', jpeg, { queueOffline: true })).rejects.toThrow(/security code/i);
    expect(await messenger.hasPendingQueue()).toBe(false);
  });

  test('deliveryDenied (403) and INBOX_FULL (429) stop auto-retry and fall back to manual retry', async () => {
    // 403 on first-contact text prekey lookup
    await messenger.sendText('blocked-peer', 'denied text', undefined, { queueOffline: true });
    mockRelay.fetchBundle.mockRejectedValueOnce(new mockRelay.ApiError(403, 'denied'));

    await messenger.pollMessages();
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect((await messenger.getMessages('blocked-peer'))[0]).toMatchObject({
      text: 'denied text', failed: true, failureReason: 'deliveryDenied', prekeyDenied: true, queued: undefined,
    });

    // Subsequent poll does NOT auto-retry
    mockRelay.fetchBundle.mockClear();
    await messenger.pollMessages();
    expect(mockRelay.fetchBundle).not.toHaveBeenCalled();

    // 429 INBOX_FULL on sendEnvelope
    await messenger.sendText('peer', 'full inbox msg', undefined, { queueOffline: true });
    mockRelay.sendEnvelope.mockRejectedValueOnce(new mockRelay.ApiError(429, 'full', { code: 'INBOX_FULL' }));

    await messenger.pollMessages();
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect((await messenger.getMessages('peer'))[0]).toMatchObject({
      text: 'full inbox msg', failed: true, failureReason: 'inboxFull', queued: undefined,
    });

    // Subsequent poll does NOT auto-retry INBOX_FULL
    mockRelay.sendEnvelope.mockClear();
    await messenger.pollMessages();
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();

    // 403 on first-contact photo prekey lookup -> permissionRequired, manual retry still works later
    await messenger.sendPhoto('photo-denied', jpeg, { queueOffline: true });
    mockRelay.fetchBundle.mockRejectedValueOnce(new mockRelay.ApiError(403, 'denied'));
    await messenger.pollMessages();
    expect(await messenger.hasPendingQueue()).toBe(false);
    const [photoRow] = await messenger.getMessages('photo-denied');
    expect(photoRow.photo).toEqual({ state: 'permissionRequired', transfer: '' });
    // Manual retry succeeds once permission is granted
    await messenger.retryMessage('photo-denied', photoRow.id);
    expect((await messenger.getMessages('photo-denied'))[0].photo?.state).toBe('queued');
  });

  test('ACCOUNT_INACTIVE keeps queued items intact in OfflineQueue and aborts flush without marking not sent or deliveryDenied', async () => {
    await messenger.sendText('first-peer', 'inactive text', undefined, { queueOffline: true });
    await messenger.sendPhoto('second-peer', jpeg, { queueOffline: true });

    mockRelay.fetchBundle.mockRejectedValueOnce(
      new mockRelay.ApiError(403, 'restricted', { code: 'ACCOUNT_INACTIVE' }),
    );

    await expect(messenger.pollMessages()).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });

    // Both items remain intact in OfflineQueue; second-peer was never attempted
    expect(await offlineQueue.readQueue('self')).toHaveLength(2);
    expect(mockRelay.fetchBundle).toHaveBeenCalledTimes(1);
    const [textRow] = await messenger.getMessages('first-peer');
    expect(textRow).toMatchObject({
      text: 'inactive text', pending: true, queued: true, textOutcome: undefined, failureReason: undefined,
    });
    const [photoRow] = await messenger.getMessages('second-peer');
    expect(photoRow.photo).toEqual({ state: 'queuedOffline', transfer: '' });
  });
});

describe('OfflineQueue — security hardenings', () => {
  test('Hardening 1a: relay URL change fails closed without flushing, marks text not sent and cancels photo + wipes media', async () => {
    await messenger.sendText('peer', 'bound to relay a', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    // Switch relay URL before reconnect
    mockRelayUrl = 'https://relay-b.test';
    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(0);
    expect(await messenger.hasPendingQueue()).toBe(false);

    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'bound to relay a', textOutcome: 'not sent', pending: undefined, queued: undefined });
    expect(msgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();
  });

  test('Hardening 1b: sender identity change fails closed without flushing, marks text not sent and cancels photo + wipes media', async () => {
    await messenger.sendText('peer', 'bound to identity a', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    // Simulate identity change across restart
    mockSecure.set('identity', 'identity-b');
    ({ messenger, offlineQueue } = launch());

    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(await messenger.hasPendingQueue()).toBe(false);

    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'bound to identity a', textOutcome: 'not sent', pending: undefined, queued: undefined });
    expect(msgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();
  });

  test('Hardening 2: expectedFingerprint mismatch holds text, cancels photo + wipes media, and blocks peer without sending', async () => {
    await messenger.sendText('peer', 'pinned to fp-peer', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    // Simulate contact fingerprint rotating while offline (even if trustRequired wasn't flagged yet)
    mockDisk.set('contacts', [
      { userId: 'peer', name: 'Bob', username: 'bob', fingerprint: 'fp-peer-rotated', lastMessage: 'Photo', updatedAt: 2, unread: 0 },
    ]);
    ({ messenger, offlineQueue } = launch());

    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(0);
    expect(await messenger.hasPendingQueue()).toBe(false);

    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'pinned to fp-peer', held: true, pending: undefined, queued: undefined });
    expect(msgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();
  });

  test('Hardening 3: crash-safe deduplication drops stale OfflineQueue text and photo entries without re-encrypting or re-staging', async () => {
    // Queue 3 texts and 2 photos, then simulate crash states where staging already committed before queue removal
    await messenger.sendText('peer', 'already-in-outbox', undefined, { queueOffline: true });
    await messenger.sendText('peer', 'already-has-wireId', undefined, { queueOffline: true });
    await messenger.sendText('peer', 'already-sent-legacy', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });

    const [tOutbox, tWire, tLegacy, pJob, pDone] = await messenger.getMessages('peer');

    // Simulate persisted crash state:
    // 1) tOutbox already has a manualOnly entry in TextOutbox (so texts.flush won't post it, and OfflineQueue must not re-encrypt it)
    mockDisk.set(textOutboxKey(), [{
      id: tOutbox.id,
      createdAt: Date.now(),
      sender: 'other-sender',
      relay: mockRelayUrl,
      fingerprint: 'fp-peer',
      manualOnly: true,
      envelope: { recipientUserId: 'peer', recipientDeviceId: 1, type: 'RATCHET', content: 'already-ct', recipientIdentityKey: 'peer-key' },
      state: { phase: 'denied', reason: 'inbox full' },
    }]);
    // 2) tWire already got a wireId; tLegacy already cleared pending & queued; pDone already reached 'queued'
    mockDisk.set('chat_peer', [
      tOutbox,
      { ...tWire, pending: undefined, queued: undefined, wireId: '999' },
      { ...tLegacy, pending: undefined, queued: undefined },
      pJob,
      { ...pDone, photo: { state: 'queued', transfer: 'existing-transfer', expiresAt } },
    ]);
    // 3) pJob already has a PhotoJobs.Outgoing entry (in idle state so pollMessages doesn't upload it)
    mockDisk.set(photoJobsKey(), {
      out: [{
        peer: 'peer',
        recipientIdentityKey: 'peer-key',
        timestamp: pJob.timestamp,
        receiptHash: 'hash-1',
        phase: 'idle',
        descriptor: { v: 1, kind: 'photo', id: pJob.id, transfer: 'tr-1', key: 'k', proof: 'p', expiresAt: 0 },
        previous: [],
      }],
      incoming: [],
      pendingPosts: [],
    });

    ({ messenger, offlineQueue } = launch());
    await messenger.pollMessages();

    // Every single stale entry was deduplicated and removed with ZERO encrypt/initiate/sendEnvelope/sealPhoto/uploadPhoto calls!
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(0);
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockProtocol.sealPhoto).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
  });

  test('Point 1: sendPhoto offline validates canonical JPEG base64 before writing media or enqueueing', async () => {
    const actualValidate = jest.requireActual<typeof import('../src/service/PhotoProtocol')>(
      '../src/service/PhotoProtocol',
    ).validatePhotoBase64;
    const validJpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP7//2Q==';
    const nonCanonicalJpeg = validJpeg.replace(/\//g, '_').replace(/\+/g, '-');
    const notJpeg = Buffer.from('not-a-jpeg-file-at-all').toString('base64');

    mockProtocol.validatePhotoBase64.mockImplementation(actualValidate);

    for (const bad of ['', 'abc', notJpeg, nonCanonicalJpeg, 'AAAA'.repeat(2_000_000)]) {
      mockWrite.mockClear();
      await expect(messenger.sendPhoto('peer', bad, { queueOffline: true })).rejects.toThrow();
      expect(mockWrite).not.toHaveBeenCalled();
      expect(await offlineQueue.readQueue('self')).toHaveLength(0);
    }

    // Valid canonical JPEG passes and enqueues cleanly
    await messenger.sendPhoto('peer', validJpeg, { queueOffline: true });
    expect(await offlineQueue.readQueue('self')).toHaveLength(1);
  });

  test('Point 2a: missing contact or missing contact.fingerprint fails closed when expectedFingerprint is set', async () => {
    await messenger.sendText('peer', 'pinned text', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    // Contact record removed completely
    mockDisk.set('contacts', []);
    ({ messenger, offlineQueue } = launch());
    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect((await messenger.getMessages('peer'))[0]).toMatchObject({ text: 'pinned text', held: true, pending: undefined, queued: undefined });
    expect((await messenger.getMessages('peer'))[1]).toMatchObject({ photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();

    // Contact present but fingerprint missing
    mockDisk.delete('chat_peer');
    mockDisk.set('contacts', [
      { userId: 'peer', name: 'Bob', username: 'bob', fingerprint: 'fp-peer', lastMessage: '', updatedAt: 1, unread: 0 },
    ]);
    ({ messenger, offlineQueue } = launch());
    await messenger.sendText('peer', 'pinned text 2', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic2] = await messenger.getMessages('peer');

    mockDisk.set('contacts', [
      { userId: 'peer', name: 'Bob', username: 'bob', lastMessage: '', updatedAt: 2, unread: 0 },
    ]);
    ({ messenger, offlineQueue } = launch());
    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect((await messenger.getMessages('peer'))[0]).toMatchObject({ text: 'pinned text 2', held: true, pending: undefined, queued: undefined });
    expect((await messenger.getMessages('peer'))[1]).toMatchObject({ photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic2.id)).toBeNull();
  });

  test('Point 2b: rejectedFingerprint matching expectedFingerprint fails closed even when trustRequired is false', async () => {
    await messenger.sendText('peer', 'rejected pin text', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    mockDisk.set('contacts', [
      {
        userId: 'peer',
        name: 'Bob',
        username: 'bob',
        fingerprint: 'fp-peer',
        rejectedFingerprint: 'fp-peer',
        trustRequired: false,
        lastMessage: 'Photo',
        updatedAt: 2,
        unread: 0,
      },
    ]);
    ({ messenger, offlineQueue } = launch());
    await messenger.pollMessages();

    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(0);
    expect(await messenger.hasPendingQueue()).toBe(false);
    expect((await messenger.getMessages('peer'))[0]).toMatchObject({ text: 'rejected pin text', held: true, pending: undefined, queued: undefined });
    expect((await messenger.getMessages('peer'))[1]).toMatchObject({ photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();
  });

  test('Point 3: incoming identity-change envelope is processed BEFORE flushing OfflineQueue in pollMessages', async () => {
    await messenger.sendText('peer', 'must not encrypt', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    mockSecure.set('spk_1', 'spk-key');
    mockSecure.set('kem_1', 'kem-key');
    mockSecure.set('opk_1', 'otk-key');

    const baseImpl = mockCrypto.getMockImplementation()!;
    mockCrypto.mockImplementation(async (op: string, args: Record<string, unknown>) => {
      if (op === 'decrypt') return null;
      if (op === 'inspect') return { initial: true, signedPreKeyId: 1, kemPreKeyId: 1, oneTimePreKeyId: 1 };
      if (op === 'respond') {
        return {
          session: 'session-peer-new',
          text: 'hello from new phone',
          fingerprint: 'fp-peer-new',
          remoteIdentityKey: 'peer-new-key',
          usedOneTimePreKeyId: 1,
        };
      }
      return baseImpl(op, args);
    });

    mockRelay.pendingEnvelopes.mockResolvedValueOnce([
      { id: 55, senderUserId: 'peer', senderUsername: 'bob', type: 'INITIAL', content: 'init-new-phone' },
    ]);
    mockRelay.pendingSenderIdentity.mockResolvedValueOnce({ identityKey: 'peer-new-key' });

    await messenger.pollMessages();

    expect(mockCrypto.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(0);
    expect(mockRelay.sendEnvelope).not.toHaveBeenCalled();
    expect(mockPhotoApi.uploadPhoto).not.toHaveBeenCalled();
    expect(await messenger.hasPendingQueue()).toBe(false);

    const msgs = await messenger.getMessages('peer');
    expect(msgs[0]).toMatchObject({ text: 'must not encrypt', held: true, pending: undefined, queued: undefined });
    expect(msgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();
  });

  test('Point 4a: enforces MAX_OFFLINE_QUEUE_PHOTOS and MAX_OFFLINE_QUEUE_ITEMS limits', async () => {
    for (let i = 0; i < offlineQueue.MAX_OFFLINE_QUEUE_PHOTOS; i++) {
      await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    }
    mockWrite.mockClear();
    await expect(messenger.sendPhoto('peer', jpeg, { queueOffline: true })).rejects.toThrow(
      'Offline photo queue is full. Reconnect to send waiting photos.',
    );
    expect(mockWrite).not.toHaveBeenCalled();
    expect(await offlineQueue.readQueue('self')).toHaveLength(offlineQueue.MAX_OFFLINE_QUEUE_PHOTOS);

    const remaining = offlineQueue.MAX_OFFLINE_QUEUE_ITEMS - offlineQueue.MAX_OFFLINE_QUEUE_PHOTOS;
    for (let i = 0; i < remaining; i++) {
      await messenger.sendText('peer', `text-${i}`, undefined, { queueOffline: true });
    }
    expect(await offlineQueue.readQueue('self')).toHaveLength(offlineQueue.MAX_OFFLINE_QUEUE_ITEMS);
    await expect(messenger.sendText('peer', 'overflow', undefined, { queueOffline: true })).rejects.toThrow(
      'Offline queue is full. Reconnect to send waiting messages.',
    );
    expect(await offlineQueue.readQueue('self')).toHaveLength(offlineQueue.MAX_OFFLINE_QUEUE_ITEMS);
    const overflowRow = (await messenger.getMessages('peer')).at(-1);
    expect(overflowRow).toMatchObject({
      text: 'overflow',
      textOutcome: 'not sent',
      pending: undefined,
      queued: undefined,
    });
  });

  test('Point 4b: sendPhoto offline rolls back queue entry and adds no chat message when writeMedia fails', async () => {
    mockWrite.mockImplementationOnce(async (name: string, value: unknown) => {
      // Allow OfflineQueue.enqueueItem write to succeed
      mockCache.set(name, value);
      mockDisk.set(name, JSON.parse(JSON.stringify(value)));
    }).mockRejectedValueOnce(new Error('disk full'));

    await expect(messenger.sendPhoto('peer', jpeg, { queueOffline: true })).rejects.toThrow('disk full');

    expect(await offlineQueue.readQueue('self')).toHaveLength(0);
    expect(await messenger.getMessages('peer')).toHaveLength(0);
  });

  test('Point 6a: blockDeliveryRequest cancels queued text as not sent (not held) and cancels/wipes queued photo only for that peer', async () => {
    await messenger.sendText('peer', 'blocked text', undefined, { queueOffline: true });
    await messenger.sendPhoto('peer', jpeg, { queueOffline: true });
    await messenger.sendText('other', 'untouched text', undefined, { queueOffline: true });
    const [, pic] = await messenger.getMessages('peer');

    await messenger.blockDeliveryRequest('peer');

    expect(mockRelay.blockDeliveryRequest).toHaveBeenCalledWith('auth', 'peer');
    const peerMsgs = await messenger.getMessages('peer');
    expect(peerMsgs[0]).toMatchObject({
      text: 'blocked text',
      textOutcome: 'not sent',
      held: undefined,
      pending: undefined,
      queued: undefined,
    });
    expect(peerMsgs[1]).toMatchObject({ text: 'Photo', photo: { state: 'cancelled', transfer: '' } });
    expect(await messenger.getPhotoData('peer', pic.id)).toBeNull();

    const remaining = await offlineQueue.readQueue('self');
    expect(remaining).toHaveLength(1);
    expect(remaining[0].peer).toBe('other');
  });

  test('Point 6b: approveTransfer refuses when OfflineQueue has queued items', async () => {
    await messenger.sendText('peer', 'unsent before move', undefined, { queueOffline: true });

    await expect(
      messenger.approveTransfer({
        transferId: 'tr-move-1',
        identityKey: 'new-phone-key',
        encryptionKey: 'enc-key',
      } as never),
    ).rejects.toThrow(
      'You have unsent queued messages. Wait for them to send or cancel them before moving to a new phone.',
    );
    expect(mockRelay.cancelTransfer).toHaveBeenCalledWith('auth');
  });
});
