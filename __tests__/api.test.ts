import { lookupUsername, register } from '../src/service/api';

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
