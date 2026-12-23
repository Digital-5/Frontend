import { fetch as expoFetch } from 'expo/fetch';
import { ApiError, onAccountInactive, setRelayAccess } from '../src/service/api';
import { ackPhoto, downloadPhoto, enablePhotos, photoStatus, uploadPhoto } from '../src/service/PhotoApi';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test/api/v1' }));

// The web entry of expo/fetch is the browser's fetch. Use real Web Responses
// to exercise binary bodies, streams and headers without a native bridge.
const fetchMock = expoFetch as unknown as jest.MockedFunction<typeof fetch>;
const base = 'https://example.test/api/v1/photos';
const token = 'test-account';

beforeEach(() => fetchMock.mockReset());

function expectRequest(url: string, method: string) {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [input, init] = fetchMock.mock.calls[0];
  expect(input).toBe(url);
  expect(init).toMatchObject({ method, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  const headers = new Headers(init?.headers);
  expect(headers.get('Authorization')).toBe(`Bearer ${token}`);
  expect(headers.get('Cache-Control')).toContain('no-store');
  return { body: init?.body, headers };
}

test('enables photo capability using the account token and no body', async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  await expect(enablePhotos(token)).resolves.toBeUndefined();
  expect(expectRequest(`${base}/capability`, 'PUT').body).toBeUndefined();
});

test('an inactive account stops subsequent photo transfers and requests a fresh access check', async () => {
  const denied = jest.fn();
  const stop = onAccountInactive(denied);
  try {
    fetchMock.mockResolvedValueOnce(Response.json({ code: 'ACCOUNT_INACTIVE' }, { status: 403 }));
    await expect(photoStatus(token, 'id')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    await expect(downloadPhoto(token, 'id')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    expect(denied).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    stop();
    setRelayAccess(true);
  }
});

const queued = { expiresAt: 1800000000000, state: 'QUEUED', receipt: null };

test('uploads only the selected byte range and puts the hash in a header', async () => {
  fetchMock.mockResolvedValue(Response.json(queued));
  const view = Uint8Array.of(11, 0, 255, 128, 42).subarray(1, 4);
  await expect(uploadPhoto(token, 'a+b &c', 'id/1', view, 'test-hash', 'peer-key')).resolves.toEqual(queued);
  const { headers, body } = expectRequest(`${base}/id%2F1?recipient=a%2Bb%20%26c`, 'PUT');
  expect(headers.get('Content-Type')).toBe('application/octet-stream');
  expect(headers.get('X-Receipt-Hash')).toBe('test-hash');
  expect(headers.get('X-Photo-Staged')).toBe('true');
  expect(headers.get('X-Recipient-Identity-Key')).toBe('peer-key');
  expect(new Uint8Array(await new Response(body).arrayBuffer())).toEqual(Uint8Array.of(0, 255, 128));
});

test.each([
  queued,
  { ...queued, state: 'DELIVERED', receipt: 'test-receipt' },
  { ...queued, state: 'EXPIRED' },
])('reads $state status for the specified transfer', async status => {
  fetchMock.mockResolvedValue(Response.json(status));
  await expect(photoStatus(token, 'id/1')).resolves.toEqual(status);
  expect(expectRequest(`${base}/id%2F1/status`, 'GET').body).toBeUndefined();
});

test.each([
  { ...queued, expiresAt: 'tomorrow' }, { ...queued, state: 'unknown' }, { ...queued, receipt: false },
])('rejects malformed status rather than exposing it to callers', async invalid => {
  fetchMock.mockResolvedValue(Response.json(invalid));
  await expect(photoStatus(token, 'id')).rejects.toBeInstanceOf(ApiError);
});

test('acknowledges the transfer with a JSON receipt, not a query parameter', async () => {
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  await expect(ackPhoto(token, 'id/1', 'test-proof')).resolves.toBeUndefined();
  const { headers, body } = expectRequest(`${base}/id%2F1/receipt`, 'PUT');
  expect(headers.get('Content-Type')).toBe('application/json');
  expect(JSON.parse(String(body))).toEqual({ receipt: 'test-proof' });
});

test('does not leave an unused successful receipt response downloading in the background', async () => {
  fetchMock.mockResolvedValue(new Response(new ReadableStream()));
  await expect(ackPhoto(token, 'id', 'test-proof')).resolves.toBeUndefined();
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

test('HTTP failures retain the status without consuming or echoing the error body', async () => {
  const response = new Response('not-for-display', { status: 410, statusText: 'not-for-display' });
  fetchMock.mockResolvedValue(response);
  const request = photoStatus(token, 'id');
  await expect(request).rejects.toBeInstanceOf(ApiError);
  await expect(request).rejects.toMatchObject({ status: 410, message: expect.not.stringContaining('not-for-display') });
  expect(response.bodyUsed).toBe(false);
});

const maxBytes = 2 * 1024 * 1024;

function streamed(chunks: Uint8Array[], headers?: Record<string, string>) {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }), { headers });
}

test('downloads opaque bytes up to and including 2 MiB without a length header', async () => {
  const last = Uint8Array.of(0, 128, 255);
  fetchMock.mockResolvedValue(streamed([new Uint8Array(maxBytes - last.length), last]));
  const bytes = await downloadPhoto(token, 'id/1');
  expect(bytes).toBeInstanceOf(Uint8Array);
  expect(bytes.byteLength).toBe(maxBytes);
  expect(bytes.slice(-3)).toEqual(last);
  expect(expectRequest(`${base}/id%2F1`, 'GET').body).toBeUndefined();
});

test('rejects an oversized Content-Length before reading any body', async () => {
  const response = streamed([], { 'Content-Length': String(maxBytes + 1) });
  fetchMock.mockResolvedValue(response);
  await expect(downloadPhoto(token, 'id')).rejects.toBeInstanceOf(ApiError);
  expect(response.bodyUsed).toBe(false);
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

test.each([undefined, '1'])('aborts at the first oversized chunk with length header %s', async length => {
  // Never send EOF: an unbounded arrayBuffer() would hang here.
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array(maxBytes));
    controller.enqueue(Uint8Array.of(255));
  } });
  fetchMock.mockResolvedValue(new Response(stream, { headers: length ? { 'Content-Length': length } : {} }));
  await expect(downloadPhoto(token, 'id')).rejects.toMatchObject({ message: expect.stringMatching(/too large/i) });
  expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

test.each(['headers', 'status body', 'binary body'])('the deadline includes stalled %s', async phase => {
  jest.useFakeTimers();
  try {
    // Simulate a stalled transport/body that does not reject on abort.
    if (phase === 'headers') fetchMock.mockReturnValue(new Promise(() => {}));
    else fetchMock.mockResolvedValue(new Response(new ReadableStream()));
    const request = phase === 'binary body' ? downloadPhoto(token, 'id') : photoStatus(token, 'id');
    const result = expect(request).rejects.toMatchObject({ status: 0, message: expect.stringMatching(/timed out/i) });
    await jest.advanceTimersByTimeAsync(12000);
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await result;
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('transport errors are neither logged nor included in the ApiError', async () => {
  const logs = (['log', 'warn', 'error'] as const).map(k => jest.spyOn(console, k).mockImplementation(() => {}));
  try {
    fetchMock.mockRejectedValue(new TypeError('sensitive transport details'));
    const request = enablePhotos(token);
    await expect(request).rejects.toBeInstanceOf(ApiError);
    await expect(request).rejects.toMatchObject({ status: 0, message: expect.not.stringContaining('sensitive') });
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

test('a changed recipient is distinguished from other upload conflicts without exposing server text', async () => {
  fetchMock.mockResolvedValue(Response.json({ code: 'IDENTITY_CHANGED', message: 'private details' }, { status: 409 }));
  await expect(uploadPhoto(token, 'peer', 'id', new Uint8Array([1]), 'hash', 'original-key'))
    .rejects.toMatchObject({ code: 'IDENTITY_CHANGED', status: 409, message: 'HTTP 409' });
});