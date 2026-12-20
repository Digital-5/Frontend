import * as api from '../src/service/api';
import * as Messenger from '../src/service/Messenger';
import * as Store from '../src/service/StoreKeys';
import { call } from '../src/crypto/engine';

// Photo transport is a native module; text-only tests need no network or media crypto.
jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: jest.fn() }));
jest.mock('../src/service/PhotoProtocol', () => ({ decodePhoto: () => null,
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
jest.mock('../src/service/api', () => ({
  ApiError: class ApiError extends Error {},
  lookupUsername: jest.fn(),
  pendingEnvelopes: jest.fn(),
  acknowledge: jest.fn(),
  sendEnvelope: jest.fn(),
}));
jest.mock('../src/service/StoreKeys', () => ({ getValue: jest.fn(), saveValue: jest.fn(), deleteValue: jest.fn() }));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1 }));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  const values = new Map([
    ['account', JSON.stringify({ userId: 'self', username: 'alice' })],
    ['identity', 'identity'],
    ['session_peer', 'session'],
  ]);
  jest.mocked(Store.getValue).mockImplementation(async (key) => values.get(key) ?? null);
  jest.mocked(Store.saveValue).mockImplementation(async (key, value) => { values.set(key, value); });
  jest.mocked(api.lookupUsername).mockResolvedValue({ userId: 'peer', username: 'bob123' });
  jest.mocked(call).mockImplementation((async (op: string) => {
    if (op === 'authToken') return 'auth';
    if (op === 'decrypt') return { session: 'session', text: 'hello', fingerprint: 'fp' };
    if (op === 'encrypt') return { session: 'session', content: 'ct', type: 'RATCHET', fingerprint: 'fp' };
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
  expect(api.sendEnvelope).toHaveBeenCalledWith('auth', expect.objectContaining({ content: 'ct', type: 'RATCHET' }));
});

test('a failed send stays visible and is marked as not sent', async () => {
  jest.mocked(api.sendEnvelope).mockRejectedValueOnce(new Error('offline'));
  await expect(Messenger.sendText('peer', 'lost')).rejects.toThrow('offline');
  expect((await Messenger.getMessages('peer')).at(-1)).toMatchObject({ text: 'lost', failed: true });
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
