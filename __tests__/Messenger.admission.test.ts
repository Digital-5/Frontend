// Only serialized storage survives a new launch.
const mockVault = new Map<string, string>();
const mockKeys = new Map<string, string>();
const mockGenerate = jest.fn(() => ({
  identity: 'local identity', signedPreKey: { id: 1, value: 'signed' }, lastResort: { id: 1, value: 'kem' },
  oneTimePreKeys: [{ id: 2, value: 'one-time' }], oneTimeKemPreKeys: [],
  upload: { identityKey: 'public', oneTimePreKeys: [{ id: 2, publicKey: 'public prekey' }] },
}));
let mockRelay = 'https://example.test/api/v1';
let mockFailWrite: string | undefined;
function mockSave(storage: Map<string, string>, name: string, value: string) {
  if (name === mockFailWrite) throw new Error('Storage unavailable');
  storage.set(name, value);
}

jest.mock('../src/service/config', () => ({ getApiUrl: () => mockRelay, DEVICE_ID: 1 }));
jest.mock('../src/service/PhotoProtocol', () => ({ newPhotoId: () => require('node:crypto').randomUUID() }));
jest.mock('../src/service/StoreKeys', () => ({
  getValue: async (key: string) => mockKeys.get(key) ?? null,
  saveValue: async (key: string, value: string) => mockSave(mockKeys, key, value),
  deleteValue: async (key: string) => { mockKeys.delete(key); },
}));
jest.mock('../src/service/LocalStore', () => ({
  read: async (key: string, fallback: unknown) => mockVault.has(key) ? JSON.parse(mockVault.get(key)!) : fallback,
  write: async (key: string, value: unknown) => mockSave(mockVault, key, JSON.stringify(value)),
}));
jest.mock('../src/crypto/engine', () => ({ call: async (op: string) => {
  if (op === 'register') return mockGenerate();
  if (op === 'authToken') return 'signed';
  throw new Error('Unexpected crypto operation');
} }));

function launch(): typeof import('../src/service/Messenger') {
  jest.resetModules();
  return require('../src/service/Messenger');
}

const account = { username: 'reader', userId: '5fd483fc-6ad4-459d-be6a-4ff7ecbb8172' };
const code = 'Ab-_'.padEnd(43, 'x');
const invitation = { inviteCode: code, expiresAt: Date.now() + 60_000, revocationSecret: 's'.repeat(43) };
const verified = { status: 1, canUseApp: true, canClaimInvite: false, canInvite: true, mode: 'ENFORCED' };
const originalFetch = global.fetch;
const http = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();

beforeEach(() => {
  mockKeys.clear();
  mockVault.clear();
  mockGenerate.mockClear();
  mockRelay = 'https://example.test/api/v1';
  mockFailWrite = undefined;
  http.mockReset();
  global.fetch = (...args) => http(...args);
});
afterEach(() => { global.fetch = originalFetch; });

test.each(['identity', 'pendingRegistration'])('no registration leaves the device if saving %s fails', async key => {
  mockFailWrite = key;
  await expect(launch().register(account.username, code)).rejects.toThrow('Storage unavailable');
  expect(http).not.toHaveBeenCalled();
});

test('a lost response and a failed UUID save reuse one durable registration across restarts', async () => {
  http.mockRejectedValueOnce(new Error('lost response'))
    .mockResolvedValueOnce(new Response(account.userId)).mockResolvedValueOnce(new Response(account.userId));
  await expect(launch().register(account.username, code)).rejects.toMatchObject({ status: 0 });
  const next = launch();
  await expect(next.getPendingUsername()).resolves.toBe(account.username);
  await expect(next.startReceivingTransfer()).rejects.toThrow(/pending registration/);
  mockRelay = 'https://other.test/api/v1';
  await expect(next.retryRegistration()).rejects.toBeInstanceOf(next.SignupServerChanged);
  expect(http).toHaveBeenCalledTimes(1);
  mockRelay = 'https://example.test/api/v1';
  mockFailWrite = 'account';
  await expect(next.retryRegistration()).rejects.toThrow('Storage unavailable');
  mockFailWrite = undefined;
  await expect(launch().retryRegistration()).resolves.toEqual(account);
  const bodies = http.mock.calls.map(([, options]) => options?.body);
  expect(bodies).toEqual([bodies[0], bodies[0], bodies[0]]);
  expect(JSON.parse(String(bodies[0]))).toMatchObject({
    username: account.username, inviteCode: code, identityKey: 'public', oneTimePreKeys: [{ id: 2, publicKey: 'public prekey' }],
    registrationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  });
  expect(mockGenerate).toHaveBeenCalledTimes(1);
  await expect(launch().getAccount()).resolves.toEqual(account);
  await expect(launch().getPendingUsername()).resolves.toBeUndefined();
  expect(mockVault.get('pendingRegistration')).not.toContain(code);
});

test('a definite rejection permits correction, but a saved account cannot be overwritten', async () => {
  const messenger = launch();
  http.mockResolvedValueOnce(Response.json({ code: 'INVITE_INVALID' }, { status: 400 }))
    .mockResolvedValueOnce(new Response(account.userId));
  await expect(messenger.register(account.username, code)).rejects.toMatchObject({ code: 'INVITE_INVALID' });
  await expect(messenger.getPendingUsername()).resolves.toBeUndefined();
  await expect(messenger.register(account.username, 'a'.repeat(43))).resolves.toEqual(account);
  await expect(messenger.register('another', code)).rejects.toThrow(/already has an account/);
  expect(http).toHaveBeenCalledTimes(2);
});

test('opening a phone move during signup cannot replace the keys of a pending attempt', async () => {
  const messenger = launch();
  http.mockRejectedValueOnce(new Error('response lost'));
  const registering = expect(messenger.register(account.username, code)).rejects.toMatchObject({ status: 0 });
  await expect(messenger.startReceivingTransfer()).rejects.toThrow(/pending registration/);
  await registering;
  expect(mockGenerate).toHaveBeenCalledTimes(1);
});

describe('existing account', () => {
  beforeEach(() => {
    mockKeys.set('account', JSON.stringify(account));
    mockKeys.set('identity', 'existing');
  });

  test('a lost claim response is confirmed by signed access, without a second claim or new keys', async () => {
    const pending = { status: 0, canUseApp: false, canClaimInvite: true, canInvite: false, mode: 'ENFORCED' };
    http.mockResolvedValueOnce(Response.json(pending)).mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce(Response.json(verified)).mockResolvedValueOnce(Response.json(verified));
    await expect(launch().claimInvite(code)).resolves.toEqual(verified);
    await expect(launch().claimInvite(code)).resolves.toEqual(verified);
    expect(http.mock.calls.map(([url]) => String(url).split('/').pop())).toEqual(['access', 'claim-invite', 'access', 'access']);
    for (const [, options] of http.mock.calls) expect(new Headers(options?.headers).get('Authorization')).toBe('Bearer signed');
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockKeys.get('identity')).toBe('existing');
    await expect(launch().getAccount()).resolves.toEqual(account);
  });

  test('the protected cancellation secret stays on the issuing device and is bound to its relay', async () => {
    http.mockResolvedValueOnce(Response.json(invitation)).mockResolvedValueOnce(new Response(null, { status: 204 }));
    const visible = { inviteCode: code, expiresAt: invitation.expiresAt };
    await expect(launch().createInvitation()).resolves.toEqual(visible);
    await expect(launch().loadInvitation()).resolves.toEqual(visible);
    mockRelay = 'https://other.test/api/v1';
    await expect(launch().loadInvitation()).resolves.toBeNull();
    await expect(launch().cancelInvitation()).rejects.toThrow(/No current invitation/);
    expect(http).toHaveBeenCalledTimes(1);
    mockRelay = 'https://example.test/api/v1';
    await launch().cancelInvitation();
    expect(http.mock.calls[1][1]?.body).toBe(JSON.stringify({ revocationSecret: invitation.revocationSecret }));
    await expect(launch().loadInvitation()).resolves.toBeNull();
  });

  test('storage failure revokes the just-issued invitation instead of displaying it', async () => {
    mockFailWrite = 'invitation';
    http.mockResolvedValueOnce(Response.json(invitation)).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(launch().createInvitation()).rejects.toThrow('Storage unavailable');
    expect(http).toHaveBeenLastCalledWith(`${mockRelay}/account/invites/revoke`, expect.objectContaining({
      body: JSON.stringify({ revocationSecret: invitation.revocationSecret }),
    }));
    await expect(launch().loadInvitation()).resolves.toBeNull();
  });
});
