import {
  ApiError, IDENTITY_CHANGED, accountAccess, approveTransfer, cancelTransfer, checkServer, claimInvite,
  createInvitation, hasCode, lookupUsername, onAccountInactive, register, revokeInvitation, sendEnvelope,
  setRelayAccess, transferChallenge,
} from '../src/service/api';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test/api/v1' }));

const originalFetch = global.fetch;
beforeEach(() => {
  jest.useFakeTimers();
  global.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
});
afterEach(() => {
  setRelayAccess(true);
  global.fetch = originalFetch;
  jest.useRealTimers();
});

test('a stalled lookup times out instead of leaving the username button stuck', async () => {
  const result = expect(lookupUsername('token', 'someone')).rejects.toThrow('Server request timed out');
  await jest.advanceTimersByTimeAsync(12000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(1);
});

const upload = {
  identityKey: 'identity',
  signedPreKey: { id: 1, publicKey: 'ec', signature: 'signature' },
  kemPreKey: { id: 1, publicKey: 'kem', signature: 'signature', lastResort: true as const },
  oneTimePreKeys: [],
  oneTimeKemPreKeys: [],
};
const inviteCode = 'Aa_-'.padEnd(43, 'x');
const registrationId = '83153d6f-029b-424f-9453-5cecfe86b85e';

test('registration also times out without automatically retrying its POST', async () => {
  const result = expect(register('someone', upload, inviteCode, registrationId)).rejects.toThrow('Server request timed out');
  await jest.advanceTimersByTimeAsync(12000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('registration sends one protocol upload with a case-sensitive code and requires a plain UUID', async () => {
  const accountId = '7c9e2a43-3a04-4ade-b847-22cc922a59d2';
  jest.mocked(fetch).mockResolvedValueOnce(new Response(accountId)).mockResolvedValueOnce(new Response('OK'));
  await expect(register('someone', upload, inviteCode, registrationId)).resolves.toBe(accountId);
  const init = jest.mocked(fetch).mock.calls[0][1];
  expect(JSON.parse(String(init?.body))).toEqual({ username: 'someone', ...upload, inviteCode, registrationId });
  expect(new Headers(init?.headers).get('Accept')).toBe('text/plain');
  expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  await expect(register('someone', upload, inviteCode, registrationId)).rejects.toThrow(/not confirmed/i);
});

test('invite errors and malformed success bodies never expose server-echoed secrets', async () => {
  jest.mocked(fetch).mockResolvedValueOnce(Response.json({ code: 'INVITE_INVALID', message: inviteCode }, { status: 400 }))
    .mockResolvedValueOnce(new Response(inviteCode));
  await expect(claimInvite('token', inviteCode)).rejects.toMatchObject({
    status: 400, code: 'INVITE_INVALID', message: expect.not.stringContaining(inviteCode),
  });
  await expect(createInvitation('token')).rejects.toThrow('Invalid account response.');
});

test('only account inactivity pauses relay requests; a signed access check and claim still work', async () => {
  const pending = { status: 0, canClaimInvite: true, canUseApp: false, canInvite: false, mode: 'ENFORCED' };
  const denied = jest.fn();
  const stop = onAccountInactive(denied);
  jest.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 403 }))
    .mockResolvedValueOnce(Response.json({ code: 'ACCOUNT_INACTIVE' }, { status: 403 }))
    .mockResolvedValueOnce(Response.json(pending))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(Response.json({ ...pending, canInvite: true }));
  try {
    await expect(lookupUsername('token', 'peer')).rejects.toMatchObject({ status: 403 });
    expect(denied).not.toHaveBeenCalled();
    await expect(lookupUsername('token', 'peer')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    await expect(lookupUsername('token', 'peer')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    expect(denied).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect(accountAccess('token')).resolves.toEqual(pending);
    await claimInvite('token', inviteCode);
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/account\/claim-invite$/), expect.objectContaining({
      body: JSON.stringify({ inviteCode }), headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }));
    await expect(accountAccess('token')).rejects.toThrow('Invalid account access response.');
  } finally { stop(); }
});

test('cancellation never sends the invitation itself', async () => {
  const invite = { inviteCode, revocationSecret: 'y'.repeat(43), expiresAt: Date.now() + 60_000 };
  jest.mocked(fetch).mockResolvedValueOnce(Response.json(invite)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  const result = await createInvitation('token');
  await revokeInvitation('token', result.revocationSecret);
  expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/account\/invites\/revoke$/), expect.objectContaining({
    method: 'POST', body: JSON.stringify({ revocationSecret: invite.revocationSecret }),
  }));
});

test('checks readiness on the saved server without an account or credentials', async () => {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, text: async () => '{"status":"UP"}' });
  global.fetch = fetchMock;

  await expect(checkServer('https://configured.test/api/v1')).resolves.toMatchObject({
    state: 'Online', httpStatus: 200, readiness: 'UP',
  });
  expect(fetchMock).toHaveBeenCalledWith('https://configured.test/api/v1/actuator/health/readiness',
    expect.objectContaining({ method: 'GET', headers: { Accept: 'application/json' } }));
});

test.each([
  [503, '{"status":"DOWN"}', 'Not ready'],
  [200, '<html>Proxy default page</html>', 'Unexpected response'],
  [404, '{}', 'Unexpected response'],
])('does not report HTTP %i with body %s as online', async (status, body, state) => {
  global.fetch = jest.fn().mockResolvedValue({
    ok: status === 200, status, text: async () => body,
  });

  await expect(checkServer('https://configured.test/api/v1')).resolves.toMatchObject({
    state, httpStatus: status,
  });
});

test('reports a timed-out health check with the original error and stack', async () => {
  const result = checkServer('https://configured.test/api/v1');
  await jest.advanceTimersByTimeAsync(12000);

  await expect(result).resolves.toMatchObject({
    state: 'Unreachable',
    details: expect.stringMatching(/Server request timed out[\s\S]+Caused by: Error: aborted[\s\S]+\bat\b/),
  });
});

test('server error codes are exposed so the app can react to them', async () => {
  jest.mocked(fetch).mockResolvedValueOnce({
    ok: false,
    status: 409,
    text: async () => JSON.stringify({ message: 'moved', status: '409 CONFLICT', code: IDENTITY_CHANGED }),
  } as Response);
  const error = await sendEnvelope('token', {
    recipientUserId: 'peer', recipientDeviceId: 1, type: 'RATCHET', content: 'ct', recipientIdentityKey: 'key',
  }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 409, message: 'moved', code: IDENTITY_CHANGED });
  expect(hasCode(error, IDENTITY_CHANGED)).toBe(true);
});

const body = { recipientUserId: 'peer', recipientDeviceId: 1, type: 'INITIAL' as const, content: 'ct', recipientIdentityKey: 'key' };
const accepted = { id: 92, senderUserId: 'self', senderDeviceId: 1, recipientUserId: 'peer', recipientDeviceId: 1, type: 'INITIAL', content: 'ct' };

test('negotiates authenticated text replay and attaches the pair only to a keyed envelope', async () => {
  const { textReplaySupported } = jest.requireActual('../src/service/api');
  const retry = { id: '42cd44ec-9871-4fc9-8104-506f6fc2c0ec', createdAt: 1788000000000 };
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, text: async () => '{"idempotentText":true,"retryWindowSeconds":86400}' })
    .mockResolvedValue({ ok: true, status: 201, text: async () => JSON.stringify(accepted) });
  expect(await textReplaySupported('token')).toBe(true);
  expect(fetch).toHaveBeenNthCalledWith(1, 'https://example.test/api/v1/messages/capabilities', expect.objectContaining({
    method: 'GET', headers: { Accept: 'application/json', Authorization: 'Bearer token' },
  }));
  expect(await sendEnvelope('token', body, retry)).toEqual(accepted);
  expect(fetch).toHaveBeenNthCalledWith(2, 'https://example.test/api/v1/messages', expect.objectContaining({ body: JSON.stringify(body),
    headers: expect.objectContaining({ 'Idempotency-Key': retry.id, 'X-Message-Created-At': String(retry.createdAt) }) }));
  await sendEnvelope('token', body);
  expect(jest.mocked(fetch).mock.calls[2][1]?.headers).not.toHaveProperty('Idempotency-Key');
  await sendEnvelope('token', body, { photoTransferId: 'transfer' });
  const photoHeaders = jest.mocked(fetch).mock.calls[3][1]?.headers;
  expect(photoHeaders).toHaveProperty('X-Photo-Transfer-Id', 'transfer');
  expect(photoHeaders).not.toHaveProperty('Idempotency-Key');
});

test.each([
  [204, null], [201, null], [200, accepted], [201, { ...accepted, content: 'different' }],
  [201, { ...accepted, id: 0 }], [201, { ...accepted, recipientUserId: 'other' }],
] as const)('does not confirm an empty or mismatching response (%s, %j)', async (status, result) => {
  jest.mocked(fetch).mockResolvedValueOnce(new Response(result && JSON.stringify(result), { status }));
  await expect(sendEnvelope('token', body)).rejects.toThrow(/relay/i);
});

test.each([404, 405, 401, 403, 500, 200])('only capability 404/405 means legacy (%i)', async status => {
  const { textReplaySupported } = jest.requireActual('../src/service/api');
  global.fetch = jest.fn().mockResolvedValue({ ok: status === 200, status, text: async () => '{}' });
  if (status === 404 || status === 405) await expect(textReplaySupported('token')).resolves.toBe(false);
  else await expect(textReplaySupported('token')).rejects.toThrow();
});

test('cancelTransfer bypasses local relay pause while transferChallenge and approveTransfer stay gated', async () => {
  setRelayAccess(false);
  jest.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }));

  await expect(transferChallenge('token')).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_INACTIVE' });
  await expect(approveTransfer('token', {
    transferId: 't1', newIdentityKey: 'k1', signature: 's1', ciphertext: 'c1', receiptHash: 'r1',
  })).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_INACTIVE' });
  expect(fetch).not.toHaveBeenCalled();

  await expect(cancelTransfer('token')).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    'https://example.test/api/v1/account/transfer',
    expect.objectContaining({
      method: 'DELETE',
      headers: expect.objectContaining({ Authorization: 'Bearer token' }),
    }),
  );
});
