// Cold launches preserve only device files and private session storage. Model each
// encryption as spending a new chain position; a retry must not reuse that position.
const mockFiles = new Map<string, unknown>();
const mockSecure = new Map<string, string>();
const mockPost = jest.fn(), mockUpload = jest.fn(), mockStatus = jest.fn(), mockEngine = jest.fn();
const mockBundle = jest.fn();
let mockSeq = 0;
jest.mock('../src/service/LocalStore', () => ({
  read: async (key: string, fallback: unknown) => mockFiles.get(key) ?? fallback,
  peek: (key: string) => mockFiles.get(key),
  write: async (key: string, value: unknown) => { mockFiles.set(key, JSON.parse(JSON.stringify(value))); },
}));
jest.mock('../src/service/StoreKeys', () => ({
  getValue: async (key: string) => mockSecure.get(key) ?? null,
  saveValue: async (key: string, value: string) => { mockSecure.set(key, value); },
  deleteValue: async (key: string) => { mockSecure.delete(key); },
}));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'fixture' }));
jest.mock('../src/service/api', () => ({ ...jest.requireActual('../src/service/api'),
  textReplaySupported: async () => true, sendEnvelope: mockPost, pendingEnvelopes: async () => [], fetchBundle: mockBundle }));
jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: async () => {}, uploadPhoto: mockUpload, photoStatus: mockStatus }));
jest.mock('../src/crypto/engine', () => ({ call: mockEngine }));
jest.mock('../src/service/PhotoProtocol', () => ({
  newPhotoId: () => `id-${++mockSeq}`, escapePhotoText: (text: string) => text, encodePhoto: JSON.stringify,
  sealPhoto: async () => ({ ciphertext: Uint8Array.of(42), key: 'fixture', proof: 'proof', receiptHash: 'hash' }),
}));
function launch(): typeof import('../src/service/Messenger') { jest.resetModules(); return require('../src/service/Messenger'); }
let client: ReturnType<typeof launch>;
const denied = () => new (require('../src/service/api').ApiError)(403, 'Forbidden');
const guidance = /ask .*allow .*profile/i;
let queued: { state: string; expiresAt: number; receipt: string | null };
beforeEach(() => {
  jest.resetAllMocks(); mockFiles.clear(); mockSecure.clear(); mockSeq = 0;
  mockSecure.set('account', JSON.stringify({ userId: 'me', username: 'reader' }));
  mockSecure.set('identity', 'fixture identity'); client = launch();
  queued = { state: 'QUEUED', expiresAt: Date.now() + 86400_000, receipt: null };
  mockUpload.mockResolvedValue(queued); mockStatus.mockResolvedValue(queued);
  mockBundle.mockResolvedValue({ identityKey: 'peer-key' });
  mockEngine.mockImplementation(async (op, args) => {
    if (op === 'bundlePeer' || op === 'sessionPeer') return { remoteIdentityKey: 'peer-key', fingerprint: 'fp' };
    if (op === 'authToken') return 'fixture';
    if (op !== 'encrypt' && op !== 'initiate') throw new Error(`Unexpected ${op}`);
    const session = (args.session ?? 'start') + '+';
    // Pending PQXDH sessions keep sending INITIAL until the first decrypted reply.
    return { session, type: session.startsWith('start') ? 'INITIAL' : 'RATCHET', content: `ct-${session}`, fingerprint: 'fp', remoteIdentityKey: 'peer-key' };
  });
});

test.each(['first', 'established'])('a denied %s text has actionable feedback; the next accepted text recovers', async kind => {
  if (kind === 'established') mockSecure.set('session_peer', 'established');
  mockPost.mockRejectedValueOnce(denied());
  await expect(client.sendText('peer', 'one')).rejects.toThrow(guidance);
  expect((await client.getMessages('peer'))[0]).toMatchObject({ failed: true, failureReason: 'deliveryDenied' });
  client = launch(); await client.pollMessages(); expect(mockPost).toHaveBeenCalledTimes(1);
  await client.sendText('peer', 'two');
  expect(mockPost.mock.calls[1][1].type).toBe(kind === 'first' ? 'INITIAL' : 'RATCHET');
  if (kind === 'established') expect(mockSecure.get('session_peer')).toBe('established++');
});

test('a denied blob upload spends no chain position and waits for an explicit retry after regrant', async () => {
  mockUpload.mockRejectedValueOnce(denied());
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  const [photo] = await client.getMessages('peer'); expect(photo.photo?.state).toBe('permissionRequired');
  client = launch(); await client.pollMessages(); expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockPost).not.toHaveBeenCalled(); expect(mockSecure.has('session_peer')).toBe(false);
  await client.retryPhoto('peer', photo.id);
  expect(mockPost.mock.calls[0][1].type).toBe('INITIAL');
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('queued');
});

test('revocation after upload pauses the INITIAL envelope durably; manual retry spends no second ratchet position', async () => {
  mockPost.mockRejectedValueOnce(denied());
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  const [photo] = await client.getMessages('peer'); const initial = mockPost.mock.calls[0][1];
  expect(initial.type).toBe('INITIAL'); expect(photo.photo?.state).toBe('permissionRequired');
  for (let i = 0; i < 2; i++) { client = launch(); await client.pollMessages(); }
  expect(mockPost).toHaveBeenCalledTimes(1);
  // A repeated manual attempt before regrant is also non-destructive.
  mockPost.mockRejectedValueOnce(denied()); await expect(client.retryPhoto('peer', photo.id)).rejects.toThrow(guidance);
  client = launch(); await client.retryPhoto('peer', photo.id);
  expect(mockPost.mock.calls.map(([, e]) => e)).toEqual([initial, initial, initial]);
  expect(mockUpload).toHaveBeenCalledTimes(1); expect(mockSecure.get('session_peer')).toBe('start+');
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('queued');
  await client.sendText('peer', 'after'); expect(mockSecure.get('session_peer')).toBe('start++');
});

test('retry reuses the denied RATCHET envelope even after an independent send advances the session', async () => {
  mockSecure.set('session_peer', 'established'); mockPost.mockRejectedValueOnce(denied());
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  const envelope = mockPost.mock.calls[0][1];
  expect(envelope).toMatchObject({ type: 'RATCHET', recipientIdentityKey: 'peer-key' });
  const [photo] = await client.getMessages('peer');
  client = launch(); await client.sendText('peer', 'after regrant');
  expect(mockSecure.get('session_peer')).toBe('established++');
  await client.retryPhoto('peer', photo.id);
  expect(mockPost.mock.calls[2][1]).toEqual(envelope);
  expect(mockEngine.mock.calls.filter(([op]) => op === 'encrypt' || op === 'initiate')).toHaveLength(2);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockSecure.get('session_peer')).toBe('established++');
});

test('an expired blocked blob is replaced, not posted, on explicit retry after regrant', async () => {
  mockSecure.set('session_peer', 'established'); mockPost.mockRejectedValueOnce(denied());
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  const [photo] = await client.getMessages('peer');
  mockStatus.mockResolvedValue({ ...queued, state: 'EXPIRED' });
  await client.sendText('peer', 'after regrant'); await client.retryPhoto('peer', photo.id);
  const [retried] = await client.getMessages('peer');
  expect(retried.id).toBe(photo.id); expect(retried.photo?.transfer).not.toBe(photo.photo?.transfer);
  expect(mockUpload).toHaveBeenCalledTimes(2); expect(mockSecure.get('session_peer')).toBe('established+++');
  client = launch(); await client.pollMessages(); expect(mockPost).toHaveBeenCalledTimes(3);
});

test('403 stops a superseded, uncertain envelope retry without deleting or rewinding the current session', async () => {
  mockSecure.set('session_peer', 'established'); mockPost.mockRejectedValueOnce(new Error('lost response'));
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow();
  const [photo] = await client.getMessages('peer'); await client.retryPhoto('peer', photo.id);
  client = launch(); mockPost.mockRejectedValueOnce(denied()); await client.pollMessages();
  expect(mockPost).toHaveBeenCalledTimes(3);
  client = launch(); await client.pollMessages(); expect(mockPost).toHaveBeenCalledTimes(3);
  await client.sendText('peer', 'after'); expect(mockSecure.get('session_peer')).toBe('established+++');
});
test('if the failed bubble write is lost, polling restores a retryable bubble without another POST', async () => {
  mockPost.mockRejectedValueOnce(denied()); await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  const [row] = await client.getMessages('peer');
  // Cold-launch snapshot between the durable pause and the subsequent chat-file write.
  mockFiles.set('chat_peer', [{ ...row, photo: { ...row.photo, state: 'uploading' } }]);
  client = launch(); await client.pollMessages();
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('permissionRequired');
  expect(mockPost).toHaveBeenCalledTimes(1);
});

test('a paused POST reconciles a late receipt for an earlier uncertain acceptance, never an unverified one', async () => {
  mockPost.mockRejectedValueOnce(new Error('response lost')); await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow();
  client = launch(); mockPost.mockRejectedValueOnce(denied()); await client.pollMessages();
  mockStatus.mockResolvedValue({ ...queued, state: 'DELIVERED', receipt: 'wrong' });
  client = launch(); await client.pollMessages();
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('permissionRequired');
  mockStatus.mockResolvedValue({ ...queued, state: 'DELIVERED', receipt: 'proof' });
  client = launch(); await client.pollMessages();
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('delivered');
  expect(mockPost).toHaveBeenCalledTimes(2);
});
test('a late proof for the superseded photo must not schedule its denied replacement for replay', async () => {
  mockPost.mockRejectedValueOnce(new Error('response lost')); await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow();
  const [first] = await client.getMessages('peer');
  mockPost.mockRejectedValueOnce(denied()); await expect(client.retryPhoto('peer', first.id)).rejects.toThrow(guidance);
  mockStatus.mockImplementation(async (_token, transfer) => transfer === first.photo?.transfer
    ? { ...queued, state: 'DELIVERED', receipt: 'proof' } : queued);
  client = launch(); await client.retryPhoto('peer', first.id);
  expect((await client.getMessages('peer'))[0].photo?.state).toBe('delivered');
  mockPost.mockClear(); await client.pollMessages(); expect(mockPost).not.toHaveBeenCalled();
});
test('a 403 fetching a photo prekey explains how to request delivery without uploading anything', async () => {
  mockBundle.mockRejectedValueOnce(denied());
  await expect(client.sendPhoto('peer', 'jpeg')).rejects.toThrow(guidance);
  expect(mockUpload).not.toHaveBeenCalled(); expect(mockPost).not.toHaveBeenCalled();
});
test('an in-place text retry clears its old delivery denial after a grant', async () => {
  mockPost.mockRejectedValueOnce(denied()); await expect(client.sendText('peer', 'again')).rejects.toThrow();
  const [first] = await client.getMessages('peer');
  await client.retryMessage('peer', first.id);
  const [retried] = await client.getMessages('peer');
  expect(mockPost.mock.calls[1]).toEqual(mockPost.mock.calls[0]);
  expect(retried.failureReason).toBeUndefined(); expect(retried.failed).toBeFalsy();
});