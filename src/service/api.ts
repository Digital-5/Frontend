import type { Envelope, PreKeyBundle, PublicKeyUpload, SendEnvelope } from 'signal-protocol-react-lib';
import { getApiUrl } from './config';

export class ApiError extends Error {
  // code is a machine-readable reason from the server, e.g. IDENTITY_CHANGED.
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

/** The recipient moved to a new phone; the session must be rebuilt from a fresh bundle. */
export const IDENTITY_CHANGED = 'IDENTITY_CHANGED';
/** The recipient (or this account) is moving to a new phone right now; try again later. */
export const TRANSFER_IN_PROGRESS = 'ACCOUNT_TRANSFER_IN_PROGRESS';

export const hasCode = (e: unknown, code: string): e is ApiError => e instanceof ApiError && e.code === code;

async function request<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const { response, text } = await transport(method, path, token, body);
  if (!response.ok) {
    let message = text;
    let code: string | undefined;
    try {
      const body = JSON.parse(text);
      message = body.message ?? text;
      code = typeof body.code === 'string' ? body.code : undefined;
    } catch {
      // not JSON
    }
    throw new ApiError(response.status, message || `HTTP ${response.status}`, code);
  }
  return (text ? (JSON.parse(text) as T) : (undefined as T));
}

async function transport(method: string, path: string, token: string | null, body?: unknown) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${getApiUrl()}${path}`, {
      method,
      headers,
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, text: await response.text() };
  } catch (e) {
    if (controller.signal.aborted) {
      throw new ApiError(0, `Server request timed out at ${getApiUrl()}. Check your connection and server URL.`);
    }
    console.warn('API transport failed', e instanceof Error ? e.message : String(e));
    throw new ApiError(0, `Cannot reach ${getApiUrl()}. Check your internet connection, DNS, and server URL.`);
  } finally {
    clearTimeout(timer);
  }
}

// The register endpoint returns the UUID as a bare string.
export async function register(username: string, upload: PublicKeyUpload): Promise<string> {
  const { response, text } = await transport('POST', '/account/register', null, { username, ...upload });
  if (!response.ok) {
    let message = text;
    try {
      message = JSON.parse(text).message ?? text;
    } catch {
      // not JSON
    }
    throw new ApiError(response.status, message);
  }
  return text.replace(/^"|"$/g, '');
}

export const keyCount = (token: string) =>
  request<{ oneTimePreKeys: number; oneTimeKemPreKeys: number }>('GET', '/keys/count', token);

export const lookupUsername = (token: string, username: string) =>
  request<{ userId: string; username: string }>(
    'GET', `/account/lookup?username=${encodeURIComponent(username)}`, token,
  );

export const registerPushToken = (token: string, deviceToken: string) =>
  request<void>('PUT', '/account/push-token', token, { token: deviceToken });

export const uploadOneTimes = (
  token: string,
  upload: Pick<PublicKeyUpload, 'oneTimePreKeys' | 'oneTimeKemPreKeys'>,
) => request<void>('POST', '/keys/one-time', token, upload);

export const fetchBundle = (token: string, userId: string, deviceId: number) =>
  request<PreKeyBundle>('GET', `/keys/${encodeURIComponent(userId)}/${deviceId}/bundle`, token);

// recipientIdentityKey is the key the message was encrypted for; the server rejects it with
// IDENTITY_CHANGED if the recipient has since moved to a new phone.
export const sendEnvelope = (token: string, envelope: SendEnvelope & { recipientIdentityKey: string }) =>
  request<Envelope>('POST', '/messages', token, envelope);

export const pendingEnvelopes = (token: string) =>
  request<(Envelope & { senderUsername?: string | null })[]>('GET', '/messages', token);

export const acknowledge = (token: string, id: number) => request<void>('DELETE', `/messages/${id}`, token);
