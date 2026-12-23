import { webcrypto } from 'node:crypto';

beforeAll(() => Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto }));
const target = { identityKey: 'new-phone', secret: Buffer.alloc(32).toString('base64') };

// Cold launches discard all module caches; only serialized fixture records survive.
const mockDisk = new Map<string, string>();
const mockKeys = new Map<string, string>();
const mockDelete = jest.fn(async (key: string) => { mockKeys.delete(key); });
const mockWipe = jest.fn(async () => { mockDisk.clear(); });
let currentKey = 'first';
const mockPost = jest.fn();
const mockBundle = jest.fn();
const mockInbox = jest.fn();
const mockIdentity = jest.fn();
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'fixture' }));
jest.mock('../src/service/api', () => {
  const { ApiError, hasCode, IDENTITY_CHANGED, TRANSFER_IN_PROGRESS } = jest.requireActual('../src/service/api');
  return { ApiError, hasCode, IDENTITY_CHANGED, TRANSFER_IN_PROGRESS, textReplaySupported: async () => true, RETRY_WINDOW_SECONDS: 86400,
    sendEnvelope: mockPost, fetchBundle: mockBundle, pendingEnvelopes: mockInbox, acknowledge: jest.fn(),
    pendingSenderIdentity: mockIdentity,
    transferChallenge: async () => ({ transferId: 'test', nonce: 'nonce' }), approveTransfer: jest.fn(), cancelTransfer: jest.fn(async () => {}),
    lookupUsername: async () => ({ userId: 'peer', username: 'fixture' }) };
});
jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: async () => {} }));
jest.mock('../src/service/PhotoProtocol', () => ({ newPhotoId: () => require('node:crypto').randomUUID(), decodePhoto: () => null,
  escapePhotoText: (s: string) => s, unescapePhotoText: (s: string) => s }));
jest.mock('../src/service/StoreKeys', () => ({ getValue: async (k: string) => mockKeys.get(k) ?? null,
  saveValue: async (k: string, v: string) => { mockKeys.set(k, v); }, deleteValue: mockDelete }));
jest.mock('../src/service/LocalStore', () => {
  const cache = new Map<string, unknown>();
  return { wipe: mockWipe, read: async (k: string, fallback: unknown) => {
    if (!cache.has(k)) cache.set(k, mockDisk.has(k) ? JSON.parse(mockDisk.get(k)!) : fallback);
    return cache.get(k);
  }, peek: (k: string) => cache.get(k), write: async (k: string, v: unknown) => {
    mockDisk.set(k, JSON.stringify(v)); cache.set(k, v);
  } };
});
jest.mock('../src/crypto/engine', () => ({ call: async (op: string, args: {
  identity?: string; localId?: string; remoteId?: string; remoteIdentityKey?: string; scanned?: string;
  bundle?: { identityKey: string }; identityKey?: string; session?: string; content?: string; text?: string;
}) => {
  const key = args.bundle?.identityKey ?? args.identityKey ?? args.session ?? args.content;
  const pin = { fingerprint: `code-${key}`, remoteIdentityKey: key };
  const expectedSafety = (id?: string, local?: string, remote?: string, remoteKey?: string) => {
    const tag = `${id}:${local}:${remote}:${remoteKey}`;
    let h = 0;
    for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) % 100000;
    const prefix = String(h).padStart(5, '0');
    return Array.from({ length: 12 }, (_, i) => String((Number(prefix) + i * 7919) % 100000).padStart(5, '0')).join(' ');
  };
  const expectedQr = (id?: string, local?: string, remote?: string, remoteKey?: string) =>
    `D5:sn:1:${id}-${local}:${remote}-${remoteKey}`;
  switch (op) {
    case 'authToken': return 'fixture-auth';
    case 'signTransfer': return 'fixture-signature';
    case 'ownFingerprint': return args.identity === 'fixture' ? 'code-self' : 'code-other';
    case 'safetyNumber': return expectedSafety(args.identity, args.localId, args.remoteId, args.remoteIdentityKey);
    case 'safetyNumberQr': return expectedQr(args.identity, args.localId, args.remoteId, args.remoteIdentityKey);
    case 'verifySafetyNumberQr': {
      if (!args.scanned?.startsWith('D5:sn:1:')) return 'invalid';
      return args.scanned === expectedQr(args.identity, args.localId, args.remoteId, args.remoteIdentityKey)
        ? 'match'
        : 'mismatch';
    }
    case 'bundlePeer': case 'sessionPeer': return pin;
    case 'initiate': case 'encrypt': return { ...pin, session: key, content: `fixture:${args.text}`, type: op === 'initiate' ? 'INITIAL' : 'RATCHET' };
    case 'decrypt': return null;
    case 'inspect': return { initial: true, signedPreKeyId: 1, kemPreKeyId: 1 };
    case 'respond': return { ...pin, text: 'incoming', session: key };
    default: throw Error('unexpected fixture operation');
  }
} }));
function launch(): typeof import('../src/service/Messenger') {
  jest.resetModules(); return require('../src/service/Messenger');
}
let m: ReturnType<typeof launch>;
beforeEach(() => {
  mockKeys.clear(); mockDisk.clear(); currentKey = 'first';
  for (const k of ['spk_1', 'kem_1']) mockKeys.set(k, 'fixture-key');
  mockKeys.set('identity', 'fixture'); mockKeys.set('account', JSON.stringify({ userId: 'self', username: 'local' }));
  mockIdentity.mockReset().mockImplementation(async () => ({ identityKey: currentKey }));
  mockBundle.mockReset().mockImplementation(async () => ({ identityKey: currentKey }));
  mockPost.mockReset().mockImplementation(async (_token, envelope) => {
    if (envelope.recipientIdentityKey !== currentKey) {
      const { ApiError, IDENTITY_CHANGED } = require('../src/service/api');
      throw new ApiError(409, 'changed', { code: IDENTITY_CHANGED });
    }
  });
  mockInbox.mockReset().mockResolvedValue([]); m = launch();
});
const sentTo = (key: string) => mockPost.mock.calls.filter(([, e]) => e.recipientIdentityKey === key).map(([, e]) => e.content);

test.each(['spk_1', 'wipe', 'account'])('a cold launch resumes a move interrupted at %s without exposing the old account', async fault => {
  await m.sendText('peer', 'before the move');
  await m.deleteChat('peer');
  mockKeys.set('sessionold_peer_0', 'archived');
  mockKeys.set('crossed_peer', 'crossed');
  mockKeys.set('opk_14', 'refill');
  mockDisk.set('counters', JSON.stringify({ ec: 15, kem: 2 }));
  m = launch();
  if (fault === 'wipe') {
    mockWipe.mockImplementationOnce(async () => {
      mockDisk.set('contacts', '{'); // File deletion left the index unreadable.
      throw new Error('storage unavailable');
    });
  } else {
    mockDelete.mockImplementation(async key => {
      if (key === fault) throw new Error('storage unavailable');
      mockKeys.delete(key);
    });
  }
  try {
    await expect(m.forgetMovedAccount()).rejects.toThrow('storage unavailable');
    expect(mockKeys.has('identity')).toBe(false);
    expect(mockKeys.has('account')).toBe(true);
    await expect(m.register('other', 'x'.repeat(43))).rejects.toThrow(/erasing/i);
  } finally { mockDelete.mockImplementation(async key => { mockKeys.delete(key); }); }
  m = launch();
  await expect(m.getAccount()).resolves.toBeNull();
  await expect(m.pollMessages()).resolves.toBe(0);
  await expect(m.register('other', 'x'.repeat(43))).rejects.toThrow(/erasing/i);
  expect(mockInbox).not.toHaveBeenCalled();
  await m.resumeAccountErasure();
  expect([...mockKeys.keys()]).toEqual([]);
  expect(mockDisk.size).toBe(0);
  m = launch(); await expect(m.getAccount()).resolves.toBeNull();
});

test.each([0, 423, 429, 503])('a transient prekey failure (%i) stays retryable across restart without allocating twice', async status => {
  const { ApiError } = require('../src/service/api');
  mockBundle.mockRejectedValueOnce(new ApiError(status, 'temporarily unavailable'));
  await expect(m.sendText('peer', 'first contact')).rejects.toThrow();
  m = launch();
  await m.pollMessages();
  const [row] = await m.getMessages('peer');
  expect(row).toMatchObject({ failed: true, failureReason: 'prekeyUnavailable' });
  expect(mockPost).not.toHaveBeenCalled();
  await Promise.all([m.retryMessage('peer', row.id), m.retryMessage('peer', row.id)]);
  expect(mockBundle).toHaveBeenCalledTimes(2);
  expect(sentTo('first')).toEqual(['fixture:first contact']);
});

test.each([24, 48])('approval after %i hours starts a new delivery window, not a new bubble', async hours => {
  const { ApiError } = require('../src/service/api');
  mockBundle.mockRejectedValueOnce(new ApiError(403, 'forbidden'));
  await expect(m.sendText('peer', 'hello')).rejects.toThrow(/allow delivery/i);
  const [original] = await m.getMessages('peer');
  const now = original.timestamp + hours * 3_600_000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    m = launch();
    await m.retryMessage('peer', original.id);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][2].createdAt).toBe(now);
    expect(await m.getMessages('peer')).toMatchObject([{ id: original.id, timestamp: original.timestamp }]);
  } finally { clock.mockRestore(); }
});

test('a full inbox pauses a reply until manual retry, keeping the complete original operation', async () => {
  const { ApiError } = require('../src/service/api');
  const reply = { author: 'Peer', snippet: 'before' };
  mockPost.mockRejectedValueOnce(new ApiError(429, 'full', { code: 'INBOX_FULL' }));
  await expect(m.sendText('peer', 'response', reply)).rejects.toThrow('full');
  m = launch(); await m.pollMessages();
  const [row] = await m.getMessages('peer');
  expect(row).toMatchObject({ replyTo: reply, failed: true, failureReason: 'inboxFull' });
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost.mock.calls[0][1].content).toContain('D5:reply:');
  await m.retryMessage('peer', row.id);
  await m.pollMessages();
  expect(mockPost).toHaveBeenCalledTimes(2);
  expect(mockPost.mock.calls[1]).toEqual(mockPost.mock.calls[0]);
  expect((await m.getMessages('peer'))[0].failed).toBeUndefined();
});

test.each([false, true])('inbox capacity never renews an expired operation (earlier response lost: %s)', async lost => {
  const { ApiError } = require('../src/service/api');
  if (lost) mockPost.mockRejectedValueOnce(new Error('response lost'));
  mockPost.mockRejectedValueOnce(new ApiError(429, 'full', { code: 'INBOX_FULL' }));
  await expect(m.sendText('peer', 'keep the deadline')).rejects.toThrow();
  const [row] = await m.getMessages('peer');
  if (lost) await expect(m.retryMessage('peer', row.id)).rejects.toThrow('full');
  const deadline = mockPost.mock.calls[0][2].createdAt + 86_400_000;
  const clock = jest.spyOn(Date, 'now').mockReturnValue(deadline);
  try {
    m = launch(); await m.pollMessages();
    await m.retryMessage('peer', row.id);
    expect(mockPost).toHaveBeenCalledTimes(lost ? 2 : 1);
    expect((await m.getMessages('peer'))[0].textOutcome).toBe(lost ? 'delivery uncertain' : 'not sent');
  } finally { clock.mockRestore(); }
});

test.each(['deleteMessage', 'clearChat', 'deleteChat'] as const)('%s removes the queued retry before a cold poll', async action => {
  mockPost.mockRejectedValueOnce(new Error('response lost'));
  await expect(m.sendText('peer', 'remove me')).rejects.toThrow('response lost');
  const [row] = await m.getMessages('peer');
  if (action === 'deleteMessage') await m.deleteMessage('peer', row.id);
  else await m[action]('peer');
  m = launch();
  await m.pollMessages();
  await m.retryMessage('peer', row.id);
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(await m.getMessages('peer')).toEqual([]);
  expect(mockKeys.get('session_peer')).toBe('first');
});

test('releasing a reviewed reply retains the quoted message through restart', async () => {
  await m.sendText('peer', 'first');
  currentKey = 'second';
  const quote = { id: 'before', author: 'Peer', snippet: 'question' };
  await m.sendText('peer', 'answer', quote);
  m = launch();
  const review = await m.compareIdentity('peer');
  expect(sentTo('second')).toEqual([]);
  await m.confirmIdentity(review);
  const { encodeReply } = require('../src/service/ReplyProtocol');
  expect(sentTo('second')).toEqual([`fixture:${encodeReply('answer', quote)}`]);
});

test('deleting a chat does not remove an outstanding identity review on the retained session', async () => {
  await holdAfterRotation('remove');
  await m.deleteChat('peer');
  m = launch();
  expect(await m.getContacts()).toEqual([]);
  expect(await m.startChat('fixture')).toMatchObject({ name: 'fixture', trustRequired: true });
  await m.sendText('peer', 'new draft');
  expect(sentTo('second')).toEqual([]);
  await m.confirmIdentity(await m.compareIdentity('peer'));
  expect(sentTo('second')).toEqual(['fixture:new draft']);
});

async function holdAfterRotation(text: string) {
  await m.sendText('peer', 'before');
  currentKey = 'second';
  await m.sendText('peer', text);
}

test('a rejected pin holds the text across launch; polling and a new text cannot bypass it', async () => {
  await holdAfterRotation('first held');
  expect(sentTo('second')).toEqual([]);
  m = launch(); await m.pollMessages(); await m.sendText('peer', 'next held');
  expect(sentTo('second')).toEqual([]);
  expect((await m.getMessages('peer')).filter(row => row.held).map(row => row.text)).toEqual(['first held', 'next held']);
});

test('a comparison from a different local identity cannot release or cancel held texts', async () => {
  await holdAfterRotation('held'); const review = await m.compareIdentity('peer');
  mockKeys.set('identity', 'different'); m = launch();
  await expect(m.confirmIdentity(review)).rejects.toThrow(/compare again/i);
  await expect(m.cancelIdentity(review)).rejects.toThrow(/compare again/i);
  expect(sentTo('second')).toEqual([]);
  expect((await m.getMessages('peer')).filter(row => row.held).map(row => row.id)).toEqual(review.heldIds);
  expect((await m.getContacts())[0].verifiedFingerprint).toBeUndefined();
});

test('username lookup is not verification; a compared key survives restart and a local rename', async () => {
  const contact = await m.startChat('fixture');
  expect(contact.verifiedFingerprint).toBeUndefined(); expect(mockBundle).not.toHaveBeenCalled();
  const comparison = await m.compareIdentity('peer');
  expect(comparison).toMatchObject({
    peer: 'peer',
    fingerprint: 'code-first',
    safetyNumber: expect.stringMatching(/^\d{5}( \d{5}){11}$/),
    qrPayload: expect.stringMatching(/^D5:sn:1:/),
    heldIds: [],
  });
  expect((await m.getContacts())[0].verifiedFingerprint).toBeUndefined();
  await m.confirmIdentity(comparison); await m.renameContact('peer', 'Alias');
  m = launch(); expect((await m.getContacts())[0]).toMatchObject({ name: 'Alias', verifiedFingerprint: 'code-first' });
  expect(mockPost).not.toHaveBeenCalled();
});

test('match releases the reviewed texts once; an incoming replacement invalidates a stale comparison', async () => {
  await m.sendText('peer', 'initial');
  const first = await m.compareIdentity('peer'); await m.confirmIdentity(first);
  currentKey = 'second';
  mockInbox.mockResolvedValueOnce([{ id: 1, senderUserId: 'peer', type: 'INITIAL', content: currentKey }]);
  await expect(m.pollMessages()).resolves.toBe(1);
  expect((await m.getContacts())[0].verifiedFingerprint).toBeUndefined();
  m = launch(); await m.sendText('peer', 'one'); await m.sendText('peer', 'two');
  await expect(m.confirmIdentity(first)).rejects.toThrow();
  expect(sentTo('second')).toEqual([]);
  const second = await m.compareIdentity('peer');
  expect(second.fingerprint).toBe('code-second'); expect(second.heldIds).toHaveLength(2);
  await Promise.allSettled([m.confirmIdentity(second), m.confirmIdentity(second)]);
  m = launch(); await m.pollMessages();
  expect(sentTo('second')).toEqual(['fixture:one', 'fixture:two']);
  expect((await m.getContacts())[0].verifiedFingerprint).toBe('code-second');
  expect((await m.getMessages('peer')).filter(row => row.held)).toEqual([]);
});

test('transfer drains a verified replacement INITIAL without a reverse send bundle', async () => {
  await m.sendText('peer', 'old'); currentKey = 'second';
  mockBundle.mockClear().mockRejectedValue(Error('no reverse permission'));
  const api = require('../src/service/api');
  mockInbox.mockResolvedValueOnce([{ id: 72, senderUserId: 'peer', type: 'INITIAL', content: currentKey }]);
  await m.approveTransfer(target);
  expect(mockIdentity).toHaveBeenCalledWith('fixture-auth', 72);
  expect(mockBundle).not.toHaveBeenCalled();
  expect((await m.getMessages('peer')).map(row => row.kind ?? row.text)).toEqual(['old', 'identity-changed', 'incoming']);
  expect((await m.getContacts())[0]).toMatchObject({ fingerprint: 'code-second', trustRequired: true });
  expect(api.acknowledge).toHaveBeenCalledWith('fixture-auth', 72);
  expect(api.approveTransfer).toHaveBeenCalled();
});

test.each(['denied', 'offline', 'superseded'])('transfer cannot discard an unverified INITIAL (%s)', async failure => {
  await m.sendText('peer', 'old'); currentKey = 'third';
  const api = require('../src/service/api');
  if (failure !== 'superseded') mockIdentity.mockRejectedValueOnce(new api.ApiError(failure === 'denied' ? 403 : 0, failure));
  mockInbox.mockResolvedValueOnce([{ id: 72, senderUserId: 'peer', type: 'INITIAL', content: 'second' }]);
  await expect(m.approveTransfer(target, undefined, [72])).rejects.toThrow('retry');
  expect(api.acknowledge).not.toHaveBeenCalled(); expect(api.approveTransfer).not.toHaveBeenCalled();
  expect(api.cancelTransfer).toHaveBeenCalled();
  expect(mockKeys.get('session_peer')).toBe('first');
  expect((await m.getMessages('peer')).map(row => row.text)).toEqual(['old']);
  expect((await m.getContacts())[0].fingerprint).toBe('code-first');
});

test('a superseded INITIAL needs current-phone verification, fresh lookup and a separate discard review', async () => {
  await m.sendText('peer', 'old');
  currentKey = 'third';
  const old = { id: 72, senderUserId: 'peer', senderUsername: 'contact', type: 'INITIAL', content: 'second' };
  mockInbox.mockResolvedValue([old]);
  for (let attempt = 0; attempt < 2; attempt++) {
    m = launch();
    await expect(m.approveTransfer(target, undefined, [72], [72])).rejects.toThrow(/compare security codes/i);
    expect(require('../src/service/api').acknowledge).not.toHaveBeenCalled();
  }
  mockInbox.mockResolvedValueOnce([old, { ...old, id: 73, content: currentKey }]);
  await expect(m.pollMessages()).resolves.toBe(1);
  expect(require('../src/service/api').acknowledge.mock.calls).toEqual([['fixture-auth', 73]]);
  await m.confirmIdentity(await m.compareIdentity('peer'));
  m = launch();
  const api = require('../src/service/api');
  await expect(m.pollMessages()).resolves.toBe(0);
  await expect(m.approveTransfer(target, undefined, [72])).rejects.toMatchObject({ ids: [72], previousPhoneIds: [72] });
  mockIdentity.mockRejectedValueOnce(new Error('offline'));
  await expect(m.approveTransfer(target, undefined, [72], [72])).rejects.toThrow(/retry/);
  expect(api.acknowledge).not.toHaveBeenCalled();
  mockInbox.mockResolvedValueOnce([old]).mockResolvedValue([]);
  await m.approveTransfer(target, undefined, [72], [72]);
  expect(api.acknowledge.mock.calls).toEqual([['fixture-auth', 72]]);
  expect(api.approveTransfer).toHaveBeenCalledTimes(1);
  expect(mockKeys.get('session_peer')).toBe('third');
  expect((await m.getMessages('peer')).map(row => row.kind ?? row.text)).toEqual(['old', 'identity-changed', 'incoming']);
});

test('cancel retains unsent text but never releases it, even after a later match', async () => {
  await holdAfterRotation('do not send');
  const review = await m.compareIdentity('peer'); await m.cancelIdentity(review);
  m = launch(); await m.pollMessages(); await m.sendText('peer', 'a different text');
  expect(sentTo('second')).toEqual([]);
  expect((await m.getMessages('peer')).find(row => row.text === 'do not send')).toMatchObject({ cancelled: true });
  await m.confirmIdentity(await m.compareIdentity('peer'));
  expect(sentTo('second')).toEqual(['fixture:a different text']);
});

test('a failed replacement lookup and a fresh bundle without a cached session both fail closed', async () => {
  await m.sendText('peer', 'old'); await m.confirmIdentity(await m.compareIdentity('peer'));
  currentKey = 'second'; mockBundle.mockRejectedValueOnce(Error('offline'));
  await m.sendText('peer', 'offline');
  m = launch(); await m.sendText('peer', 'still held');
  expect((await m.getContacts())[0].verifiedFingerprint).toBeUndefined();
  expect(sentTo('second')).toEqual([]);
  await m.confirmIdentity(await m.compareIdentity('peer'));
  mockKeys.delete('session_peer'); m = launch(); currentKey = 'third';
  await m.sendText('peer', 'no session'); expect(sentTo('third')).toEqual([]);
  expect((await m.getMessages('peer')).find(row => row.text === 'no session')?.held).toBe(true);
});

test('a stale local session cannot strand verification of the current registered code', async () => {
  await m.sendText('peer', 'before');
  mockKeys.set('session_peer', 'obsolete'); m = launch();
  await m.sendText('peer', 'stale session');
  expect(sentTo('obsolete')).toEqual([]);
  const review = await m.compareIdentity('peer'); expect(review.fingerprint).toBe('code-first');
  await m.confirmIdentity(review);
  expect(sentTo('first')).toEqual(['fixture:before', 'fixture:stale session']);
});

test('review after restart includes all transfer-queued texts for the changed peer before release', async () => {
  await m.sendText('peer', 'before');
  const { ApiError, TRANSFER_IN_PROGRESS } = require('../src/service/api');
  mockPost.mockRejectedValueOnce(new ApiError(423, 'moving', { code: TRANSFER_IN_PROGRESS }));
  await m.sendText('peer', 'in outbox');
  currentKey = 'second'; await m.sendText('peer', 'rejected');
  m = launch(); const review = await m.compareIdentity('peer'); expect(review.heldIds).toHaveLength(2);
  await m.cancelIdentity(review); m = launch(); await m.confirmIdentity(await m.compareIdentity('peer'));
  await m.pollMessages(); expect(sentTo('second')).toEqual([]);
});

test('an interrupted release cannot let later text bypass the remaining held draft', async () => {
  await holdAfterRotation('one'); await m.sendText('peer', 'two');
  const review = await m.compareIdentity('peer');
  mockPost.mockRejectedValueOnce(Error('offline'));
  await expect(m.confirmIdentity(review)).rejects.toThrow('offline');
  m = launch(); await m.sendText('peer', 'later');
  expect(sentTo('second')).toEqual(['fixture:one']);
  expect((await m.getMessages('peer')).filter(row => row.held).map(row => row.text)).toEqual(['two', 'later']);
});

test('a second rotation between comparison and match cannot release text to the latest key', async () => {
  await holdAfterRotation('held'); const review = await m.compareIdentity('peer');
  currentKey = 'third'; await m.confirmIdentity(review);
  m = launch(); await m.pollMessages(); await m.sendText('peer', 'later');
  expect(sentTo('second')).toEqual([]); expect(sentTo('third')).toEqual([]);
  expect((await m.getContacts())[0].verifiedFingerprint).toBeUndefined();
  await m.confirmIdentity(await m.compareIdentity('peer'));
  expect(sentTo('third')).toEqual(['fixture:held', 'fixture:later']);
});

test('cancelling while replacement lookup is offline sends nothing and leaves the barrier intact', async () => {
  await m.sendText('peer', 'old'); currentKey = 'second'; mockBundle.mockRejectedValue(Error('offline'));
  await m.sendText('peer', 'cancel offline'); const row = (await m.getMessages('peer')).find(m => m.held)!;
  const lookups = mockBundle.mock.calls.length; await m.cancelHeldTexts('peer', [row.id]);
  m = launch(); await m.sendText('peer', 'still held'); await m.pollMessages();
  expect(mockBundle).toHaveBeenCalledTimes(lookups); expect(sentTo('second')).toEqual([]);
  expect((await m.getMessages('peer')).find(m => m.id === row.id)?.cancelled).toBe(true);
});

test('a lost acceptance is never released to a replacement, even after an explicit match', async () => {
  mockPost.mockRejectedValueOnce(Error('response lost after enqueue'));
  await expect(m.sendText('peer', 'old phone only')).rejects.toThrow('response lost');
  currentKey = 'second'; m = launch(); await m.pollMessages();
  await m.sendText('peer', 'review this instead');
  const [uncertain] = await m.getMessages('peer');
  const review = await m.compareIdentity('peer');
  expect(review.heldIds).toHaveLength(1); expect(review.heldIds).not.toContain(uncertain.id);
  await m.confirmIdentity(review); await m.retryMessage('peer', uncertain.id);
  m = launch(); await m.pollMessages();
  expect((await m.getMessages('peer'))[0].textOutcome).toBe('delivery uncertain');
  expect(sentTo('second')).toEqual(['fixture:review this instead']);
});

test('account suspension preserves the original text for delivery after reactivation, not peer approval', async () => {
  const { ApiError } = require('../src/service/api');
  mockPost.mockRejectedValueOnce(new ApiError(403, 'paused', { code: 'ACCOUNT_INACTIVE' }));
  await expect(m.sendText('peer', 'resume')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  expect((await m.getMessages('peer'))[0].failureReason).not.toBe('deliveryDenied');
  m = launch();
  await m.pollMessages();
  expect(mockPost).toHaveBeenCalledTimes(2);
  expect(mockPost.mock.calls[1]).toEqual(mockPost.mock.calls[0]);
});

async function denyReviewedSend() {
  await holdAfterRotation('held');
  const review = await m.compareIdentity('peer');
  mockPost.mockRejectedValueOnce(new (require('../src/service/api').ApiError)(403, 'Forbidden'));
  await expect(m.confirmIdentity(review)).rejects.toThrow(/allow delivery/i);
  return review;
}

test('a denied reviewed text cannot be released by polling or a stale retry after mismatch', async () => {
  const review = await denyReviewedSend();
  await m.cancelIdentity(await m.compareIdentity('peer'));
  m = launch(); await m.pollMessages(); await m.retryMessage('peer', review.heldIds[0]);
  expect(sentTo('second')).toEqual(['fixture:held']); // only the rejected POST
});

test('a mismatch invalidates an earlier empty comparison, not just its current batch of held IDs', async () => {
  await m.startChat('fixture');
  const stale = await m.compareIdentity('peer'); await m.cancelIdentity(stale);
  m = launch();
  await expect(m.confirmIdentity(stale)).rejects.toThrow();
  await m.sendText('peer', 'still blocked'); await m.pollMessages();
  expect(mockPost).not.toHaveBeenCalled();
});

test('a denied reviewed send remains explicitly retryable after checking the same code again', async () => {
  const review = await denyReviewedSend();
  m = launch(); await m.confirmIdentity(await m.compareIdentity('peer'));
  await m.pollMessages(); expect(sentTo('second')).toHaveLength(1);
  await m.retryMessage('peer', review.heldIds[0]);
  const attempts = mockPost.mock.calls.filter(([, e]) => e.recipientIdentityKey === 'second');
  expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
});

test('verification never adopts an unbound legacy transfer hold as a draft', async () => {
  await holdAfterRotation('reviewable');
  const rows = await m.getMessages('peer');
  mockDisk.set('chat_peer', JSON.stringify([...rows, { id: 'legacy', text: 'unbound', timestamp: 1, isSent: true, pending: true }]));
  mockDisk.set('outbox', JSON.stringify([{ peer: 'peer', id: 'legacy', text: 'unbound' }]));
  m = launch(); const review = await m.compareIdentity('peer'); expect(review.heldIds).not.toContain('legacy');
  await m.confirmIdentity(review); await m.pollMessages();
  expect(sentTo('second')).toEqual(['fixture:reviewable']);
  expect((await m.getMessages('peer')).find(row => row.id === 'legacy')?.textOutcome).toBe('delivery uncertain');
});

test('verifySafetyNumberQr returns match, mismatch, and invalid and rejects stale or wrong-peer reviews', async () => {
  await m.startChat('fixture');
  const review = await m.compareIdentity('peer');
  expect(review.safetyNumber).toMatch(/^\d{5}( \d{5}){11}$/);
  expect(review.qrPayload).toBe('D5:sn:1:fixture-self:peer-first');

  // Cached on contact for Contact Info display
  expect((await m.getContacts())[0]).toMatchObject({
    safetyNumber: review.safetyNumber,
    safetyNumberQr: review.qrPayload,
    remoteIdentityKey: 'first',
  });

  await expect(m.verifySafetyNumberQr('peer', review.qrPayload, review)).resolves.toBe('match');
  await expect(m.verifySafetyNumberQr('peer', 'D5:sn:1:other-self:peer-wrong', review)).resolves.toBe('mismatch');
  await expect(m.verifySafetyNumberQr('peer', 'https://example.com/not-a-qr', review)).resolves.toBe('invalid');
  await expect(m.verifySafetyNumberQr('wrong-peer', review.qrPayload, review)).rejects.toThrow(/compare again/i);

  // Rotating peer identity or changing local identity invalidates QR verification for the old review.
  mockKeys.set('identity', 'different');
  m = launch();
  await expect(m.verifySafetyNumberQr('peer', review.qrPayload, review)).rejects.toThrow(/compare again/i);
});

test('clearIdentityVerification removes verified status without blocking sends and invalidates prior reviews', async () => {
  await m.sendText('peer', 'hello');
  const review = await m.compareIdentity('peer');
  await m.confirmIdentity(review);
  expect((await m.getContacts())[0]).toMatchObject({ verifiedFingerprint: 'code-first', trustRequired: false });

  await m.clearIdentityVerification(review);
  const afterClear = (await m.getContacts())[0];
  expect(afterClear.verifiedFingerprint).toBeUndefined();
  expect(afterClear.trustRequired).toBe(false);

  // Stale review from before clearing verification cannot be replayed.
  await expect(m.confirmIdentity(review)).rejects.toThrow(/compare again/i);
  await expect(m.clearIdentityVerification(review)).rejects.toThrow(/compare again/i);

  // Messaging still works after clearing verification (returns to default encrypted TOFU state).
  await m.sendText('peer', 'still works');
  expect(sentTo('first')).toEqual(['fixture:hello', 'fixture:still works']);
});

test('identity rotation clears rejected safetyNumber and publishes the replacement symmetric safetyNumber on the notice', async () => {
  await m.sendText('peer', 'before');
  const firstReview = await m.compareIdentity('peer');
  currentKey = 'second';
  mockBundle.mockRejectedValueOnce(Error('offline'));
  await m.sendText('peer', 'held while offline');

  // While replacement lookup is offline, the rejected safety number must not remain cached.
  const offlineContact = (await m.getContacts())[0];
  expect(offlineContact.trustRequired).toBe(true);
  expect(offlineContact.safetyNumber).toBeUndefined();
  expect(offlineContact.safetyNumberQr).toBeUndefined();

  // Once the replacement key is fetched during compareIdentity, the new symmetric code is stored and recorded.
  const secondReview = await m.compareIdentity('peer');
  expect(secondReview.safetyNumber).not.toBe(firstReview.safetyNumber);
  expect(secondReview.qrPayload).not.toBe(firstReview.qrPayload);
  const notice = (await m.getMessages('peer')).find(row => row.kind === 'identity-changed');
  expect(notice).toMatchObject({ fingerprint: 'code-second', safetyNumber: secondReview.safetyNumber });
});
