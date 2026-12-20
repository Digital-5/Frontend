// Cold launches discard all module caches; only serialized fixture records survive.
const mockDisk = new Map<string, string>();
const mockKeys = new Map<string, string>();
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
  saveValue: async (k: string, v: string) => { mockKeys.set(k, v); }, deleteValue: async (k: string) => { mockKeys.delete(k); } }));
jest.mock('../src/service/LocalStore', () => {
  const cache = new Map<string, unknown>();
  return { read: async (k: string, fallback: unknown) => {
    if (!cache.has(k)) cache.set(k, mockDisk.has(k) ? JSON.parse(mockDisk.get(k)!) : fallback);
    return cache.get(k);
  }, peek: (k: string) => cache.get(k), write: async (k: string, v: unknown) => {
    mockDisk.set(k, JSON.stringify(v)); cache.set(k, v);
  } };
});
jest.mock('../src/crypto/engine', () => ({ call: async (op: string, args: {
  identity?: string; bundle?: { identityKey: string }; identityKey?: string; session?: string; content?: string; text?: string;
}) => {
  const key = args.bundle?.identityKey ?? args.identityKey ?? args.session ?? args.content;
  const pin = { fingerprint: `code-${key}`, remoteIdentityKey: key };
  switch (op) {
    case 'authToken': return 'fixture-auth';
    case 'signTransfer': return 'fixture-signature';
    case 'ownFingerprint': return args.identity === 'fixture' ? 'code-self' : 'code-other';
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

test('a rejected pin holds the text across launch; polling and a new text cannot bypass it', async () => {
  await m.sendText('peer', 'before'); currentKey = 'second';
  await m.sendText('peer', 'first held');
  expect(sentTo('second')).toEqual([]);
  m = launch(); await m.pollMessages(); await m.sendText('peer', 'next held');
  expect(sentTo('second')).toEqual([]);
  expect((await m.getMessages('peer')).filter(row => row.held).map(row => row.text)).toEqual(['first held', 'next held']);
});

test('a comparison from a different local identity cannot release or cancel held texts', async () => {
  await m.sendText('peer', 'before'); currentKey = 'second';
  await m.sendText('peer', 'held'); const review = await m.compareIdentity('peer');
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
  expect(comparison).toMatchObject({ peer: 'peer', fingerprint: 'code-first', ownFingerprint: 'code-self', heldIds: [] });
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
  await m.approveTransfer('fixture-new-phone');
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
  await expect(m.approveTransfer('fixture-new-phone', undefined, [72])).rejects.toThrow('retry');
  expect(api.acknowledge).not.toHaveBeenCalled(); expect(api.approveTransfer).not.toHaveBeenCalled();
  expect(api.cancelTransfer).toHaveBeenCalled();
  expect(mockKeys.get('session_peer')).toBe('first');
  expect((await m.getMessages('peer')).map(row => row.text)).toEqual(['old']);
  expect((await m.getContacts())[0].fingerprint).toBe('code-first');
});

test('cancel retains unsent text but never releases it, even after a later match', async () => {
  await m.sendText('peer', 'before'); currentKey = 'second';
  await m.sendText('peer', 'do not send');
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

test('reporting a mismatch on first contact blocks sending, unlike skipping the comparison', async () => {
  await m.startChat('fixture'); await m.cancelIdentity(await m.compareIdentity('peer'));
  m = launch(); await m.sendText('peer', 'after mismatch');
  expect(sentTo('first')).toEqual([]);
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
  await m.sendText('peer', 'before'); currentKey = 'second';
  await m.sendText('peer', 'one'); await m.sendText('peer', 'two');
  const review = await m.compareIdentity('peer');
  mockPost.mockRejectedValueOnce(Error('offline'));
  await expect(m.confirmIdentity(review)).rejects.toThrow('offline');
  m = launch(); await m.sendText('peer', 'later');
  expect(sentTo('second')).toEqual(['fixture:one']);
  expect((await m.getMessages('peer')).filter(row => row.held).map(row => row.text)).toEqual(['two', 'later']);
});

test('a second rotation between comparison and match cannot release text to the latest key', async () => {
  await m.sendText('peer', 'before'); currentKey = 'second';
  await m.sendText('peer', 'held'); const review = await m.compareIdentity('peer');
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

test('a denied reviewed text cannot be released by polling or a stale retry after mismatch', async () => {
  await m.sendText('peer', 'initial'); currentKey = 'second';
  await m.sendText('peer', 'held'); const review = await m.compareIdentity('peer');
  mockPost.mockRejectedValueOnce(new (require('../src/service/api').ApiError)(403, 'Forbidden'));
  await expect(m.confirmIdentity(review)).rejects.toThrow(/allow delivery/i);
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
  await m.sendText('peer', 'initial'); currentKey = 'second'; await m.sendText('peer', 'held');
  const review = await m.compareIdentity('peer');
  mockPost.mockRejectedValueOnce(new (require('../src/service/api').ApiError)(403, 'Forbidden'));
  await expect(m.confirmIdentity(review)).rejects.toThrow(/allow delivery/i);
  m = launch(); await m.confirmIdentity(await m.compareIdentity('peer'));
  await m.pollMessages(); expect(sentTo('second')).toHaveLength(1);
  await m.retryMessage('peer', review.heldIds[0]);
  const attempts = mockPost.mock.calls.filter(([, e]) => e.recipientIdentityKey === 'second');
  expect(attempts).toHaveLength(2); expect(attempts[1]).toEqual(attempts[0]);
});

test('verification never adopts an unbound legacy transfer hold as a draft', async () => {
  await m.sendText('peer', 'before'); currentKey = 'second'; await m.sendText('peer', 'reviewable');
  const rows = await m.getMessages('peer');
  mockDisk.set('chat_peer', JSON.stringify([...rows, { id: 'legacy', text: 'unbound', timestamp: 1, isSent: true, pending: true }]));
  mockDisk.set('outbox', JSON.stringify([{ peer: 'peer', id: 'legacy', text: 'unbound' }]));
  m = launch(); const review = await m.compareIdentity('peer'); expect(review.heldIds).not.toContain('legacy');
  await m.confirmIdentity(review); await m.pollMessages();
  expect(sentTo('second')).toEqual(['fixture:reviewable']);
  expect((await m.getMessages('peer')).find(row => row.id === 'legacy')?.textOutcome).toBe('delivery uncertain');
});
