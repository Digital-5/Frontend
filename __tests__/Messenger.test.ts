import * as api from '../src/service/api';
import * as Messenger from '../src/service/Messenger';
import * as Store from '../src/service/StoreKeys';
import { call } from '../src/crypto/engine';

// Photo transport is a native module; text-only tests need no network or media crypto.
jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: jest.fn() }));
jest.mock('../src/service/PhotoProtocol', () => ({ newPhotoId: () => require('node:crypto').randomUUID(), decodePhoto: () => null,
  escapePhotoText: (text: string) => text, unescapePhotoText: (text: string) => text }));
jest.mock('../src/crypto/engine', () => ({ call: jest.fn() }));
jest.mock('../src/service/LocalStore', () => {
  const values = new Map<string, unknown>();
  return {
    read: jest.fn(async (name: string, fallback: unknown) => (values.has(name) ? values.get(name) : fallback)),
    peek: jest.fn((name: string) => values.get(name)),
    write: jest.fn(async (name: string, value: unknown) => { values.set(name, value); }),
  };
});
jest.mock('../src/service/api', () => {
  const actual = jest.requireActual('../src/service/api');
  return {
    ApiError: actual.ApiError,
    hasCode: actual.hasCode,
    IDENTITY_CHANGED: actual.IDENTITY_CHANGED,
    TRANSFER_IN_PROGRESS: actual.TRANSFER_IN_PROGRESS,
    textReplaySupported: jest.fn(async () => false), RETRY_WINDOW_SECONDS: 86400,
    fetchBundle: jest.fn(), pendingSenderIdentity: jest.fn(),
    lookupUsername: jest.fn(),
    pendingEnvelopes: jest.fn(),
    acknowledge: jest.fn(),
    sendEnvelope: jest.fn(),
  };
});
jest.mock('../src/service/StoreKeys', () => ({ getValue: jest.fn(), saveValue: jest.fn(), deleteValue: jest.fn() }));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'fixture' }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let storeValues: Map<string, string>;

beforeEach(() => {
  const values = new Map([
    ['account', JSON.stringify({ userId: 'self', username: 'alice' })],
    ['identity', 'identity'],
    ['session_peer', 'session'],
  ]);
  storeValues = values;
  jest.mocked(Store.getValue).mockImplementation(async (key) => values.get(key) ?? null);
  jest.mocked(Store.saveValue).mockImplementation(async (key, value) => { values.set(key, value); });
  jest.mocked(Store.deleteValue).mockImplementation(async (key) => { values.delete(key); });
  jest.mocked(api.lookupUsername).mockResolvedValue({ userId: 'peer', username: 'bob123' });
  jest.mocked(call).mockImplementation((async (op: string, args?: { remoteIdentityKey?: string }) => {
    if (op === 'authToken') return 'auth';
    if (op === 'sessionPeer') return { remoteIdentityKey: 'old-key', fingerprint: 'fp' };
    if (op === 'safetyNumber') return `11111 22222 33333 44444 55555 66666 77777 88888 99999 00000 12345 ${args?.remoteIdentityKey === 'new-key' ? '54321' : '67890'}`;
    if (op === 'safetyNumberQr') return `D5:sn:1:self:${args?.remoteIdentityKey ?? 'old-key'}`;
    if (op === 'inspect') return { initial: false };
    if (op === 'decrypt') return { session: 'session', text: 'hello', fingerprint: 'fp' };
    if (op === 'encrypt') {
      return { session: 'session', content: 'ct', type: 'RATCHET', fingerprint: 'fp', remoteIdentityKey: 'old-key' };
    }
    throw new Error(`unexpected op ${op}`);
  }) as typeof call);
});

test('starts a chat by username and reopening it does not overwrite a local name', async () => {
  await expect(Messenger.startChat('bob123')).resolves.toMatchObject({ userId: 'peer', name: 'bob123' });
  expect(api.lookupUsername).toHaveBeenCalledWith('auth', 'bob123');
  await Messenger.renameContact('peer', '  Bob at work  ');
  await expect(Messenger.startChat('bob123')).resolves.toMatchObject({ name: 'Bob at work', username: 'bob123' });
  expect(await Messenger.getContacts()).toHaveLength(1);
});

test('incoming envelopes supply a username without overwriting a local alias', async () => {
  const envelope = {
    id: 1, senderUserId: 'peer', senderUsername: 'bob123', senderDeviceId: 1,
    recipientUserId: 'self', recipientDeviceId: 1, type: 'RATCHET' as const, content: 'encrypted',
  };
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([envelope]);
  await expect(Messenger.pollMessages()).resolves.toBe(1);
  expect(await Messenger.getContacts()).toEqual([expect.objectContaining({ name: 'Bob at work', username: 'bob123' })]);
  expect(await Messenger.getMessages('peer')).toEqual([expect.objectContaining({ text: 'hello', isSent: false })]);
  expect(api.acknowledge).toHaveBeenCalledWith('auth', 1);
});

test('a sent message appears immediately, before encryption and delivery finish', async () => {
  let deliver!: () => void;
  jest.mocked(api.sendEnvelope).mockReturnValueOnce(new Promise((resolve) => { deliver = () => resolve({} as never); }));
  const sending = Messenger.sendText('peer', 'hi');
  await flush();
  const shown = (await Messenger.getMessages('peer')).at(-1);
  expect(shown).toMatchObject({ text: 'hi', isSent: true, pending: true });
  deliver();
  await sending;
  expect((await Messenger.getMessages('peer')).at(-1)).toMatchObject({ text: 'hi', pending: undefined });
  expect(api.sendEnvelope).toHaveBeenCalledWith('auth',
    expect.objectContaining({ content: 'ct', type: 'RATCHET', recipientIdentityKey: 'old-key' }));
});

test('a lost legacy response stays visible with uncertain delivery', async () => {
  jest.mocked(api.sendEnvelope).mockRejectedValueOnce(new Error('offline'));
  await expect(Messenger.sendText('peer', 'lost')).rejects.toThrow('offline');
  expect((await Messenger.getMessages('peer')).at(-1)).toMatchObject({ text: 'lost', textOutcome: 'delivery uncertain' });
});

test('a stalled inbox request does not block marking read or renaming contacts', async () => {
  let finishFetch!: (_envelopes: Awaited<ReturnType<typeof api.pendingEnvelopes>>) => void;
  const fetched = new Promise<Awaited<ReturnType<typeof api.pendingEnvelopes>>>((resolve) => { finishFetch = resolve; });
  jest.mocked(api.pendingEnvelopes).mockReturnValueOnce(fetched);
  const poll = Messenger.pollMessages();
  await flush();
  try {
    await Messenger.markRead('peer');
    await Messenger.renameContact('peer', 'Renamed while offline');
    expect(await Messenger.getContacts()).toEqual([expect.objectContaining({ name: 'Renamed while offline', unread: 0 })]);
  } finally {
    finishFetch([]);
    await poll;
  }
});

test('does not rename an unknown contact', async () => {
  await expect(Messenger.renameContact('missing', 'Nobody')).rejects.toThrow('Contact not found.');
});

test('own profile edits are saved locally while the username stays fixed', async () => {
  await expect(Messenger.getProfile()).resolves.toEqual({ displayName: '', status: '' });
  await Messenger.updateProfile({ displayName: '  Alice A.  ', status: ' Out hiking ' });
  await Messenger.updateProfile({ status: 'Back home', username: 'mallory' } as Partial<Messenger.Profile>);
  await expect(Messenger.getProfile()).resolves.toEqual({ displayName: 'Alice A.', status: 'Back home' });
  await expect(Messenger.getAccount()).resolves.toMatchObject({ username: 'alice' });
  expect(storeValues.get('account')).toBe(JSON.stringify({ userId: 'self', username: 'alice' }));
});

test('rejects profile values that are too long', async () => {
  await expect(Messenger.updateProfile({ displayName: 'x'.repeat(61) })).rejects.toThrow('display name');
  await expect(Messenger.updateProfile({ status: 'x'.repeat(141) })).rejects.toThrow('status');
  await expect(Messenger.getProfile()).resolves.toEqual({ displayName: 'Alice A.', status: 'Back home' });
});

// --- contacts moving to a new phone ---

type CallArgs = { session?: string; content?: string };
const baseCall = () => jest.mocked(call).getMockImplementation()!;
const mockCall = (override: (op: string, args: CallArgs) => unknown) => {
  const fallback = baseCall();
  jest.mocked(call).mockImplementation((async (op: string, args: CallArgs) => {
    const result = await override(op, args);
    return result === undefined ? fallback(op as never, args as never) : result;
  }) as typeof call);
};

const envelopeFrom = (peer: string, id: number, content = 'encrypted') => ({
  id, senderUserId: peer, senderUsername: peer, senderDeviceId: 1,
  recipientUserId: 'self', recipientDeviceId: 1, type: content === 'initial' ? 'INITIAL' as const : 'RATCHET' as const, content,
});

const initialAware = (op: string, args: CallArgs) =>
  op === 'inspect'
    ? (args.content === 'initial' ? { initial: true, signedPreKeyId: 1, kemPreKeyId: 1 } : { initial: false })
    : undefined;

test('a changed key gets a visible notice and a fresh handshake after confirmation', async () => {
  await Messenger.startChat('bob123');
  jest.mocked(api.sendEnvelope)
    .mockRejectedValueOnce(new api.ApiError(409, 'moved', { code: api.IDENTITY_CHANGED }))
    .mockResolvedValueOnce({} as never);
  jest.mocked(api.fetchBundle).mockResolvedValue({ identityKey: 'new-key' } as never);
  mockCall((op, args) => op === 'sessionPeer' && args.session === 'fresh' ? { remoteIdentityKey: 'new-key' } : op === 'ownFingerprint' ? 'self-fp' : op === 'bundlePeer' ? { fingerprint: 'fp-new', remoteIdentityKey: 'new-key' } : (op === 'initiate'
    ? { session: 'fresh', content: 'init', type: 'INITIAL', fingerprint: 'fp-new', remoteIdentityKey: 'new-key' }
    : undefined));

  await Messenger.sendText('peer', 'are you there?');
  expect(api.sendEnvelope).not.toHaveBeenCalledWith('auth', expect.objectContaining({ recipientIdentityKey: 'new-key' }));
  expect(storeValues.has('session_peer')).toBe(false);
  await Messenger.confirmIdentity(await Messenger.compareIdentity('peer'));

  expect(api.sendEnvelope).toHaveBeenLastCalledWith('auth',
    expect.objectContaining({ type: 'INITIAL', content: 'init', recipientIdentityKey: 'new-key' }));
  expect(storeValues.get('session_peer')).toBe('fresh');
  const messages = await Messenger.getMessages('peer');
  expect(messages.at(-2)).toMatchObject({ text: 'are you there?', pending: undefined });
  expect(messages.at(-1)).toMatchObject({ kind: 'identity-changed', fingerprint: 'fp-new' });
  expect((await Messenger.getContacts()).find((c) => c.userId === 'peer'))
    .toMatchObject({ fingerprint: 'fp-new', identityChangedAt: expect.any(Number) });
});

test('messages to a contact who is moving stay pending and are sent on a later poll', async () => {
  jest.mocked(api.sendEnvelope).mockRejectedValueOnce(new api.ApiError(423, 'moving', { code: api.TRANSFER_IN_PROGRESS }));
  // The previous confirmed send installed the replacement session.
  mockCall(op => op === 'sessionPeer' ? { remoteIdentityKey: 'new-key' } : op === 'encrypt' ? { session: 'fresh', content: 'ct-new', type: 'RATCHET',
    fingerprint: 'fp-new', remoteIdentityKey: 'new-key' } : undefined);
  const held = async () => (await Messenger.getMessages('peer')).find((m) => m.text === 'later please');
  await expect(Messenger.sendText('peer', 'later please')).resolves.toBeUndefined();
  expect(await held()).toMatchObject({ pending: true });
  expect((await held())?.failed).toBeUndefined();

  jest.mocked(api.sendEnvelope).mockResolvedValueOnce({} as never);
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([]);
  await Messenger.pollMessages();
  expect(await held()).toMatchObject({ pending: undefined });
  expect(api.sendEnvelope).toHaveBeenLastCalledWith('auth', expect.objectContaining({ recipientUserId: 'peer' }));
});

test('a new handshake replaces the session and keeps the old one for late messages', async () => {
  storeValues.set('session_carol', 'carol-old');
  storeValues.set('spk_1', 'spk');
  storeValues.set('kem_1', 'kem');
  mockCall((op, args) => {
    if (op === 'sessionPeer') return { remoteIdentityKey: 'carol-key', fingerprint: 'fp-carol', pending: false };
    if (op === 'respond') return { session: 'carol-new', text: 'hi again', fingerprint: 'fp-carol' };
    if (op === 'decrypt') {
      if (args.content !== 'initial' && args.session === 'carol-old') return { session: 'carol-old-2', text: 'late message', fingerprint: 'fp-carol' };
      return null;
    }
    return initialAware(op, args);
  });

  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([envelopeFrom('carol', 10, 'initial')]);
  await Messenger.pollMessages();
  expect(storeValues.get('session_carol')).toBe('carol-new');
  expect(storeValues.get('sessionold_carol_0')).toBe('carol-old');

  // A message on the older session still decrypts, and that session becomes current again.
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([envelopeFrom('carol', 11)]);
  await expect(Messenger.pollMessages()).resolves.toBe(1);
  expect(storeValues.get('session_carol')).toBe('carol-old-2');
  expect(storeValues.get('sessionold_carol_0')).toBe('carol-new');
  const messages = await Messenger.getMessages('carol');
  // Same safety number throughout: a crossed handshake is not a new phone.
  expect(messages.map((m) => m.kind ?? m.text)).toEqual(['hi again', 'late message']);
});

test('a handshake from a contact with a new key shows the notice before their message', async () => {
  storeValues.set('spk_1', 'spk');
  storeValues.set('kem_1', 'kem');
  jest.mocked(api.pendingSenderIdentity).mockResolvedValueOnce({ identityKey: 'dave-new-key' });
  let fingerprint = 'fp-dave';
  mockCall((op, args) => {
    if (op === 'sessionPeer') return { remoteIdentityKey: 'old-key', fingerprint: 'fp-dave', pending: false };
    if (op === 'bundlePeer') return { remoteIdentityKey: 'dave-new-key', fingerprint: 'fp-dave-new' };
    if (op === 'respond') return { session: `dave-${fingerprint}`, text: `hello from ${fingerprint}`, fingerprint };
    if (op === 'decrypt') return null;
    return initialAware(op, args);
  });
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([envelopeFrom('dave', 20, 'initial')]);
  await Messenger.pollMessages();

  fingerprint = 'fp-dave-new';
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([envelopeFrom('dave', 21, 'initial')]);
  await Messenger.pollMessages();
  const messages = await Messenger.getMessages('dave');
  expect(messages.map((m) => m.kind ?? m.text))
    .toEqual(['hello from fp-dave', 'identity-changed', 'hello from fp-dave-new']);
  expect(storeValues.get('session_dave')).toBe('dave-fp-dave-new');
  // Sessions with the old key can never decrypt anything again.
  expect(storeValues.has('sessionold_dave_0')).toBe(false);
});

// --- retrying failed texts ---

test('tapping a failed text re-sends it in place, and a second failure marks it failed again', async () => {
  jest.mocked(api.textReplaySupported).mockResolvedValue(true);
  storeValues.set('session_frank', 'session');
  jest.mocked(api.sendEnvelope).mockRejectedValueOnce(new Error('offline'));
  await expect(Messenger.sendText('frank', 'retry me')).rejects.toThrow('offline');
  const [failed] = await Messenger.getMessages('frank');
  expect(failed).toMatchObject({ textOutcome: 'delivery uncertain' });

  jest.mocked(api.sendEnvelope).mockRejectedValueOnce(new Error('still offline'));
  await expect(Messenger.retryMessage('frank', failed.id)).rejects.toThrow('still offline');
  expect(await Messenger.getMessages('frank')).toEqual([expect.objectContaining({ id: failed.id, textOutcome: 'delivery uncertain' })]);

  jest.mocked(api.sendEnvelope).mockResolvedValueOnce({} as never);
  await Messenger.retryMessage('frank', failed.id);
  const messages = await Messenger.getMessages('frank');
  expect(messages).toEqual([expect.objectContaining({ id: failed.id, text: 'retry me', timestamp: failed.timestamp })]);
  expect(messages[0].failed).toBeUndefined();
  expect(messages[0].pending).toBeUndefined();
});

test('pre-journal pending and unbound held texts never authorize a resend', async () => {
  const Local = jest.requireMock('../src/service/LocalStore') as { write: (_name: string, _value: unknown) => Promise<void> };
  const text = (id: string) => ({ id, text: id, isSent: true, timestamp: 1, pending: true });
  await Local.write('chat_grace', [text('interrupted'), text('held'), { ...text('old-failure'), pending: false, failed: true }]);
  await Local.write('outbox', [{ peer: 'grace', id: 'held', text: 'held' }]);

  const [interrupted, held, oldFailure] = await Messenger.getMessages('grace');
  expect(interrupted).toMatchObject({ id: 'interrupted', textOutcome: 'delivery uncertain', pending: undefined });
  expect(held).toMatchObject({ id: 'held', textOutcome: 'delivery uncertain' });
  expect(held.failed).toBeUndefined();
  expect(oldFailure).toMatchObject({ textOutcome: 'delivery uncertain', failed: undefined });
});
