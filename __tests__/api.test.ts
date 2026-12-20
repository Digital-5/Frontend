import { ApiError, IDENTITY_CHANGED, checkServer, hasCode, lookupUsername, register, sendEnvelope } from '../src/service/api';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test/api/v1' }));

const originalFetch = global.fetch;
beforeEach(() => {
  jest.useFakeTimers();
  global.fetch = jest.fn((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
});

test('a stalled lookup times out instead of leaving the username button stuck', async () => {
  const result = expect(lookupUsername('token', 'someone')).rejects.toThrow('Server request timed out');
  await jest.advanceTimersByTimeAsync(12000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('registration also times out without automatically retrying its POST', async () => {
  const result = expect(register('someone', {
    identityKey: 'identity',
    signedPreKey: { id: 1, publicKey: 'ec', signature: 'signature' },
    kemPreKey: { id: 1, publicKey: 'kem', signature: 'signature', lastResort: true },
    oneTimePreKeys: [],
    oneTimeKemPreKeys: [],
  })).rejects.toThrow('Server request timed out');
  await jest.advanceTimersByTimeAsync(12000);
  await result;
  expect(fetch).toHaveBeenCalledTimes(1);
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
