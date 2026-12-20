import type { Envelope, PreKeyBundle, PublicKeyUpload, SendEnvelope } from 'signal-protocol-react-lib';
import { getApiUrl } from './config';
import { errorDetails } from './errorDetails';

export class ApiError extends Error {
  // code is a machine-readable reason from the server, e.g. IDENTITY_CHANGED.
  code?: string;

  constructor(public status: number, message: string, { code, cause }: { code?: string; cause?: unknown } = {}) {
    super(message, { cause });
    this.code = code;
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
    throw new ApiError(response.status, message || `HTTP ${response.status}`, { code });
  }
  return (text ? (JSON.parse(text) as T) : (undefined as T));
}

async function transport(method: string, path: string, token: string | null, body?: unknown, baseUrl = getApiUrl()) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { response, text: await response.text() };
  } catch (e) {
    if (controller.signal.aborted) {
      throw new ApiError(0, `Server request timed out at ${baseUrl}. Check your connection and server URL.`, { cause: e });
    }
    throw new ApiError(0, `Cannot reach ${baseUrl}. Check your internet connection, DNS, and server URL.`, { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

type Readiness = 'UP' | 'DOWN' | 'OUT_OF_SERVICE' | 'UNKNOWN';

export type ServerCheck = {
  state: 'Online' | 'Not ready' | 'Unexpected response' | 'Unreachable';
  checkedAt: number;
  durationMs: number;
  httpStatus?: number;
  readiness?: Readiness;
  details?: string;
};

export async function checkServer(baseUrl: string): Promise<ServerCheck> {
  const started = performance.now();
  const timing = () => ({ checkedAt: Date.now(), durationMs: Math.round(performance.now() - started) });
  try {
    const { response, text } = await transport('GET', '/actuator/health/readiness', null, undefined, baseUrl);
    let readiness: Readiness | undefined;
    try {
      const body: unknown = JSON.parse(text);
      if (body && typeof body === 'object' && 'status' in body) {
        const { status } = body;
        if (status === 'UP' || status === 'DOWN' || status === 'OUT_OF_SERVICE' || status === 'UNKNOWN') {
          readiness = status;
        }
      }
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      // A proxy or an older backend can return HTML instead of readiness JSON.
    }
    const state = response.ok && readiness === 'UP' ? 'Online'
      : response.status >= 500 || (response.ok && readiness && readiness !== 'UP') ? 'Not ready'
      : 'Unexpected response';
    return {
      ...timing(), state, readiness, httpStatus: response.status,
      details: state === 'Unexpected response' ? 'Expected a readiness response from the D5 backend. Check the base URL and backend version.' : undefined,
    };
  } catch (e) {
    return {
      ...timing(),
      state: 'Unreachable',
      details: errorDetails(e),
    };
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

// --- moving an account to a new phone (see Backend AccountTransferService) ---

/** Pending messages must be fetched before the old phone may approve a transfer. */
export const PENDING_MESSAGES = 'PENDING_MESSAGES';

export type TransferChallenge = { transferId: string; nonce: string; expiresAt: number };

/** Old phone: starts a transfer. The account is locked until it completes, is cancelled or expires. */
export const transferChallenge = (token: string) =>
  request<TransferChallenge>('POST', '/account/transfer/challenge', token, {});

/** Old phone: approves the new phone's identity key with a signature from the current identity key. */
export const approveTransfer = (
  token: string,
  approval: { transferId: string; newIdentityKey: string; signature: string },
) => request<void>('POST', '/account/transfer/approve', token, approval);

/** Old phone: aborts the transfer and unlocks the account. */
export const cancelTransfer = (token: string) => request<void>('DELETE', '/account/transfer', token);

/** New phone, no token yet: takes over the account once the old phone approved this identity key (404 until then). */
export const completeTransfer = (upload: PublicKeyUpload) =>
  request<{ userId: string; username: string }>('POST', '/account/transfer/complete', null, upload);

/** Any authenticated call; used by the old phone to notice that its keys were replaced. */
export const accountStatus = (token: string) => request<unknown>('GET', '/account/status', token);
