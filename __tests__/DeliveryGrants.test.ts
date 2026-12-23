import * as Messenger from '../src/service/Messenger';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test/api/v1' }));
jest.mock('../src/crypto/engine', () => ({ call: async (op: string) => {
  if (op === 'authToken') return 'fixture';
  throw new Error('Unexpected engine operation');
} }));
jest.mock('../src/service/StoreKeys', () => ({ getValue: async (key: string) => key === 'account'
  ? JSON.stringify({ userId: 'recipient', username: 'reader' }) : key === 'identity' ? 'identity' : null }));
jest.mock('../src/service/LocalStore', () => {
  const files = new Map<string, unknown>();
  return { read: async (key: string, fallback: unknown) => files.get(key) ?? fallback,
    peek: (key: string) => files.get(key), write: async (key: string, value: unknown) => files.set(key, value) };
});

const original = global.fetch;
const fetchMock = jest.fn();
beforeEach(() => { global.fetch = fetchMock.mockReset(); });
afterEach(() => { global.fetch = original; });
const reply = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status });

test('lookup, open and mark-read never grant delivery; only explicit actions mutate the recipient’s grant', async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { userId: 'sender/1', username: 'other' }))
    .mockResolvedValueOnce(reply(200, { allowed: false })).mockResolvedValueOnce(reply(204))
    .mockResolvedValueOnce(reply(200, { allowed: true })).mockResolvedValueOnce(reply(204));
  const { userId } = await Messenger.startChat('other');
  await Messenger.getMessages(userId);
  await Messenger.markRead(userId);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await expect(Messenger.getDeliveryGrant(userId)).resolves.toBe(false);
  await Messenger.setDeliveryGrant(userId, true);
  await expect(Messenger.getDeliveryGrant(userId)).resolves.toBe(true);
  await Messenger.setDeliveryGrant(userId, false);
  const grantCalls = fetchMock.mock.calls.slice(1);
  expect(grantCalls.map(([, init]) => init.method)).toEqual(['GET', 'PUT', 'GET', 'DELETE']);
  for (const [url, init] of grantCalls) {
    expect(url).toBe('https://example.test/api/v1/delivery-grants/sender%2F1');
    expect(init.headers.Authorization).toBe('Bearer fixture');
    expect(init.body).toBeUndefined();
  }
});

test('a malformed grant cannot be interpreted as allowed or denied', async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { allowed: 'false' }));
  await expect(Messenger.getDeliveryGrant('peer')).rejects.toThrow();
});

test('reopening the same peer waits for its outstanding edit, without blocking another peer', async () => {
  let finish!: () => void;
  fetchMock.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(reply(204)); }))
    .mockResolvedValueOnce(reply(200, { allowed: false })).mockResolvedValueOnce(reply(200, { allowed: true }));
  const saving = Messenger.setDeliveryGrant('a', true);
  const reopened = Messenger.getDeliveryGrant('a');
  await expect(Messenger.getDeliveryGrant('b')).resolves.toBe(false);
  expect(fetchMock.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['a', 'b']);
  finish(); await saving;
  await expect(reopened).resolves.toBe(true);
});
const senderId = 'aaaaaaaa-0000-4400-8000-aaaaaaaaaaaa';
const requestId = 'bbbbbbbb-0000-4400-8000-bbbbbbbbbbbb';
test('inbox settings and request decisions use the authenticated wire contract, never a content envelope', async () => {
  const rows = [{ senderId, requestId, username: 'reader' }];
  for (const response of [reply(200, { protectedInbox: false }), reply(200, { protectedInbox: true }),
    reply(204), reply(200, rows), reply(204), reply(204), reply(204)]) fetchMock.mockResolvedValueOnce(response);
  await expect(Messenger.getInboxProtection()).resolves.toBe(false);
  await Messenger.enableInboxProtection();
  await Messenger.requestDelivery(senderId);
  await expect(Messenger.getDeliveryRequests()).resolves.toEqual(rows);
  await Messenger.acceptDeliveryRequest(senderId, requestId);
  await Messenger.declineDeliveryRequest(senderId);
  await Messenger.blockDeliveryRequest(senderId);
  expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url.split('/api/v1')[1], init.body])).toEqual([
    ['GET', '/delivery-grants/settings', undefined], ['PUT', '/delivery-grants/settings', '{"protectedInbox":true}'],
    ['POST', `/delivery-requests/${senderId}`, undefined], ['GET', '/delivery-requests', undefined],
    ['PUT', `/delivery-requests/${senderId}/accept/${requestId}`, undefined], ['DELETE', `/delivery-requests/${senderId}`, undefined],
    ['PUT', `/delivery-requests/${senderId}/block`, undefined],
  ]);
  for (const [, init] of fetchMock.mock.calls) {
    expect(init.headers.Authorization).toBe('Bearer fixture');
    if (init.body === undefined) expect(init.headers['Content-Type']).toBeUndefined();
  }
});

test('invalid settings are unknown, and opt-in requires true from the server', async () => {
  fetchMock.mockResolvedValueOnce(reply(200, { protectedInbox: 'false' })).mockResolvedValueOnce(reply(200, { protectedInbox: false }));
  await expect(Messenger.getInboxProtection()).rejects.toThrow();
  await expect(Messenger.enableInboxProtection()).rejects.toThrow();
});
test.each([{}, [null], [{ senderId: 'settings', requestId, username: 'reader' }], [{ senderId, requestId, username: null }],
  [{ senderId, username: 'reader' }], [{ senderId, requestId: 'invalid', username: 'reader' }]].map(bad => ({ bad })))(
  'a malformed incoming list must not become an actionable request', async ({ bad }) => {
    fetchMock.mockResolvedValueOnce(reply(200, bad));
    await expect(Messenger.getDeliveryRequests()).rejects.toThrow();
  });
test('a stale approval never falls back to an unconditional profile grant', async () => {
  fetchMock.mockResolvedValueOnce(reply(409, { code: 'STALE_DELIVERY_REQUEST' }));
  await expect(Messenger.acceptDeliveryRequest(senderId, requestId)).rejects.toMatchObject({ status: 409, code: 'STALE_DELIVERY_REQUEST' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
test('a generic success page cannot confirm a grant or a request', async () => {
  fetchMock.mockResolvedValueOnce(reply(200, {})).mockResolvedValueOnce(reply(200, {}));
  await expect(Messenger.setDeliveryGrant(senderId, true)).rejects.toThrow();
  await expect(Messenger.requestDelivery(senderId)).rejects.toThrow();
});

test('blocked contacts list and unblock use the authenticated wire contract and require 204 for unblock', async () => {
  const blocked = [{ senderId, username: 'reader', extraIgnored: true }];
  fetchMock.mockResolvedValueOnce(reply(200, blocked))
    .mockResolvedValueOnce(reply(204))
    .mockResolvedValueOnce(reply(200, {}));
  await expect(Messenger.getBlockedContacts()).resolves.toEqual([{ senderId, username: 'reader' }]);
  await expect(Messenger.unblockContact(senderId)).resolves.toBeUndefined();
  await expect(Messenger.unblockContact(senderId)).rejects.toThrow();
  expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url.split('/api/v1')[1], init.body])).toEqual([
    ['GET', '/delivery-requests/blocked', undefined],
    ['DELETE', `/delivery-requests/${senderId}/block`, undefined],
    ['DELETE', `/delivery-requests/${senderId}/block`, undefined],
  ]);
  for (const [, init] of fetchMock.mock.calls) {
    expect(init.headers.Authorization).toBe('Bearer fixture');
    expect(init.headers['Content-Type']).toBeUndefined();
  }
});

test.each([
  {},
  [null],
  [{ senderId: 'not-a-uuid', username: 'reader' }],
  [{ senderId, username: null }],
  [{ senderId, username: '   ' }],
  [{ senderId }],
].map(bad => ({ bad })))(
  'a malformed blocked contacts payload is rejected',
  async ({ bad }) => {
    fetchMock.mockResolvedValueOnce(reply(200, bad));
    await expect(Messenger.getBlockedContacts()).rejects.toThrow('Invalid blocked contacts.');
  },
);

test('unblockContact serializes via orderGrantWrite and getBlockedContacts waits for pending block/unblock writes', async () => {
  let finishBlock!: () => void;
  let finishUnblock!: () => void;
  fetchMock
    .mockImplementationOnce(() => new Promise(resolve => { finishBlock = () => resolve(reply(204)); }))
    .mockResolvedValueOnce(reply(200, { allowed: false }))
    .mockImplementationOnce(() => new Promise(resolve => { finishUnblock = () => resolve(reply(204)); }))
    .mockResolvedValueOnce(reply(200, { allowed: false }))
    .mockResolvedValueOnce(reply(200, []));

  const blocking = Messenger.blockDeliveryRequest(senderId);
  const unblocking = Messenger.unblockContact(senderId);
  const readingSameGrant = Messenger.getDeliveryGrant(senderId);
  const readingBlocked = Messenger.getBlockedContacts();
  // Unrelated peer reads do not wait for senderId's block/unblock queue.
  await expect(Messenger.getDeliveryGrant('other-peer')).resolves.toBe(false);
  expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url.split('/api/v1')[1]])).toEqual([
    ['PUT', `/delivery-requests/${senderId}/block`],
    ['GET', '/delivery-grants/other-peer'],
  ]);

  finishBlock();
  await blocking;
  // DELETE runs only after PUT finished, and before same-peer GET or blocked-list GET.
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url.split('/api/v1')[1]])).toEqual([
    ['PUT', `/delivery-requests/${senderId}/block`],
    ['GET', '/delivery-grants/other-peer'],
    ['DELETE', `/delivery-requests/${senderId}/block`],
  ]);

  finishUnblock();
  await unblocking;
  await expect(readingSameGrant).resolves.toBe(false);
  await expect(readingBlocked).resolves.toEqual([]);
  expect(fetchMock.mock.calls.map(([url, init]) => [init.method, url.split('/api/v1')[1]])).toEqual([
    ['PUT', `/delivery-requests/${senderId}/block`],
    ['GET', '/delivery-grants/other-peer'],
    ['DELETE', `/delivery-requests/${senderId}/block`],
    ['GET', `/delivery-grants/${senderId}`],
    ['GET', '/delivery-requests/blocked'],
  ]);
});
