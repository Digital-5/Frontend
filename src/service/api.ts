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

const inactiveListeners = new Set<() => void>();
let relayPaused = false;

export function onAccountInactive(listener: () => void) {
  inactiveListeners.add(listener);
  return () => { inactiveListeners.delete(listener); };
}

// Stop already queued work too. Access checks, claims, transfer cancellation and the old phone's status poll stay available.
export function setRelayAccess(allowed: boolean) {
  relayPaused = !allowed;
}

const inactive = () => new ApiError(403, 'Account access is restricted.', { code: 'ACCOUNT_INACTIVE' });

export function requireRelayAccess() {
  if (relayPaused) throw inactive();
}

export function accountInactive() {
  if (!relayPaused) {
    relayPaused = true;
    inactiveListeners.forEach(listener => listener());
  }
  return inactive();
}

function httpError(status: number, text: string, sensitive = false) {
  let message = text;
  let code: string | undefined;
  try {
    const body = JSON.parse(text);
    message = typeof body?.message === 'string' ? body.message : text;
    code = typeof body?.code === 'string' ? body.code : undefined;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (status === 403 && code === 'ACCOUNT_INACTIVE') return accountInactive();
  if (sensitive) {
    // An error page or a validation response can echo the submitted code.
    if (code && !['INVITE_INVALID', 'REGISTRATION_CONFLICT', 'REGISTRATION_ID_INVALID', 'INVITE_RATE_LIMITED'].includes(code)) {
      code = undefined;
    }
    message = 'Account request failed.';
  }
  return new ApiError(status, message || `HTTP ${status}`, { code });
}

async function request<T>(method: string, path: string, token: string | null, body?: unknown, expectedStatus?: number, extraHeaders?: Record<string, string>): Promise<T> {
  const bypassRelayGate = (method === 'GET' && path === '/account/status')
    || (method === 'DELETE' && path === '/account/transfer');
  if (token && !bypassRelayGate) requireRelayAccess();
  const { response, text } = await transport(method, path, token, body, getApiUrl(), extraHeaders);
  if (!response.ok) throw httpError(response.status, text);
  if (expectedStatus !== undefined && response.status !== expectedStatus) throw new Error('Unexpected relay response.');
  return (text ? (JSON.parse(text) as T) : (undefined as T));
}

async function transport(method: string, path: string, token: string | null, body?: unknown, baseUrl = getApiUrl(), extraHeaders?: Record<string, string>) {
  const headers: Record<string, string> = { Accept: 'application/json', ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const controller = new AbortController();
  const largeArchive = path === '/account/transfer/approve-history' || path === '/account/transfer/history';
  const timer = setTimeout(() => controller.abort(), largeArchive ? 120000 : 12000);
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

export type AccountAccess = {
  status: 0 | 1 | 2 | 3;
  canUseApp: boolean;
  canClaimInvite: boolean;
  canInvite: boolean;
  mode: 'GRACE' | 'ENFORCED';
};

export type Invitation = { inviteCode: string; expiresAt: number; revocationSecret: string };

async function admission(path: string, token: string | null, expected: 200 | 204, body?: unknown) {
  const method = path === 'access' ? 'GET' : 'POST';
  const { response, text } = await transport(method, `/account/${path}`, token, body, getApiUrl(), {
    Accept: path === 'register' ? 'text/plain' : 'application/json',
    'Cache-Control': 'no-store',
  });
  if (!response.ok) throw httpError(response.status, text, true);
  if (response.status !== expected) throw new Error('Unexpected account response.');
  return text;
}

function accountJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    throw new Error('Invalid account response.');
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function register(username: string, upload: PublicKeyUpload, inviteCode: string, registrationId: string) {
  const id = await admission('register', null, 200, { username, ...upload, inviteCode, registrationId });
  if (!uuid.test(id)) throw new Error('Registration was not confirmed.');
  return id;
}

export async function accountAccess(token: string): Promise<AccountAccess> {
  const result = accountJson(await admission('access', token, 200)) as Partial<AccountAccess> | null;
  const { status, canUseApp, canClaimInvite, canInvite, mode } = result ?? {};
  if ((status !== 0 && status !== 1 && status !== 2 && status !== 3) ||
      (mode !== 'GRACE' && mode !== 'ENFORCED') || typeof canUseApp !== 'boolean' ||
      typeof canInvite !== 'boolean' || typeof canClaimInvite !== 'boolean' ||
      (canInvite && (!canUseApp || status !== 1)) || (canClaimInvite && status !== 0) ||
      (canUseApp && status !== 1 && !(canClaimInvite && mode === 'GRACE'))) {
    throw new Error('Invalid account access response.');
  }
  return { status, canUseApp, canClaimInvite, canInvite, mode };
}

export async function claimInvite(token: string, inviteCode: string) {
  await admission('claim-invite', token, 204, { inviteCode });
}

export async function createInvitation(token: string): Promise<Invitation> {
  requireRelayAccess();
  const result = accountJson(await admission('invites', token, 200)) as Partial<Invitation> | null;
  const { inviteCode, expiresAt, revocationSecret } = result ?? {};
  const valid = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
  if (!valid(inviteCode) || !valid(revocationSecret) || inviteCode === revocationSecret ||
      typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error('Invalid invitation response.');
  }
  return { inviteCode, expiresAt, revocationSecret };
}

export async function revokeInvitation(token: string, revocationSecret: string) {
  requireRelayAccess();
  await admission('invites/revoke', token, 204, { revocationSecret });
}

export const keyCount = (token: string) =>
  request<{ oneTimePreKeys: number; oneTimeKemPreKeys: number }>('GET', '/keys/count', token);

export const lookupUsername = (token: string, username: string) =>
  request<{ userId: string; username: string }>(
    'GET', `/account/lookup?username=${encodeURIComponent(username)}`, token,
  );

const grantPath = (senderId: string) => `/delivery-grants/${encodeURIComponent(senderId)}`;

export async function getDeliveryGrant(token: string, senderId: string): Promise<boolean> {
  const result = await request<{ allowed?: unknown }>('GET', grantPath(senderId), token);
  if (typeof result?.allowed !== 'boolean') throw new Error('Invalid delivery permission response.');
  return result.allowed;
}

export const setDeliveryGrant = (token: string, senderId: string, allowed: boolean) =>
  request<void>(allowed ? 'PUT' : 'DELETE', grantPath(senderId), token, undefined, 204);

const settingsPath = '/delivery-grants/settings';
const requestPath = (id: string) => `/delivery-requests/${encodeURIComponent(id)}`;
export type DeliveryRequest = { senderId: string; username: string; requestId: string };
export type BlockedContact = { senderId: string; username: string };

export async function getInboxProtection(token: string): Promise<boolean> {
  const value = await request<{ protectedInbox?: unknown }>('GET', settingsPath, token);
  if (typeof value?.protectedInbox !== 'boolean') throw new Error('Invalid inbox settings.');
  return value.protectedInbox;
}

// There is intentionally no client operation to turn protection off.
export async function enableInboxProtection(token: string): Promise<void> {
  const value = await request<{ protectedInbox?: unknown }>('PUT', settingsPath, token, { protectedInbox: true });
  if (value?.protectedInbox !== true) throw new Error('Inbox protection was not confirmed.');
}

export const requestDelivery = (token: string, recipientId: string) =>
  request<void>('POST', requestPath(recipientId), token, undefined, 204);

export async function getDeliveryRequests(token: string): Promise<DeliveryRequest[]> {
  const rows = await request<unknown>('GET', '/delivery-requests', token);
  if (!Array.isArray(rows) || !rows.every(row => typeof row?.senderId === 'string' && uuid.test(row.senderId)
    && typeof row.requestId === 'string' && uuid.test(row.requestId)
    && typeof row.username === 'string' && row.username.trim().length > 0)) throw new Error('Invalid delivery requests.');
  return rows.map(({ senderId, username, requestId }) => ({ senderId, username, requestId }));
}

export const acceptDeliveryRequest = (token: string, senderId: string, requestId: string) =>
  request<void>('PUT', `${requestPath(senderId)}/accept/${encodeURIComponent(requestId)}`, token, undefined, 204);
export const declineDeliveryRequest = (token: string, senderId: string) =>
  request<void>('DELETE', requestPath(senderId), token, undefined, 204);
export const blockDeliveryRequest = (token: string, senderId: string) =>
  request<void>('PUT', `${requestPath(senderId)}/block`, token, undefined, 204);

export async function getBlockedContacts(token: string): Promise<BlockedContact[]> {
  const rows = await request<unknown>('GET', '/delivery-requests/blocked', token);
  if (!Array.isArray(rows) || !rows.every(row => typeof row?.senderId === 'string' && uuid.test(row.senderId)
    && typeof row.username === 'string' && row.username.trim().length > 0)) throw new Error('Invalid blocked contacts.');
  return rows.map(({ senderId, username }) => ({ senderId, username }));
}

export const unblockContact = (token: string, senderId: string) =>
  request<void>('DELETE', `${requestPath(senderId)}/block`, token, undefined, 204);

export const unsupportedDeliveryControls = (e: unknown) =>
  e instanceof ApiError && [404, 405, 501].includes(e.status);

export const registerPushToken = (token: string, deviceToken: string) =>
  request<void>('PUT', '/account/push-token', token, { token: deviceToken });

export const uploadOneTimes = (
  token: string,
  upload: Pick<PublicKeyUpload, 'oneTimePreKeys' | 'oneTimeKemPreKeys'>,
) => request<void>('POST', '/keys/one-time', token, upload);

export const fetchBundle = (token: string, userId: string, deviceId: number) =>
  request<PreKeyBundle>('GET', `/keys/${encodeURIComponent(userId)}/${deviceId}/bundle`, token);

export type TextRetry = { id: string; createdAt: number };
// recipientIdentityKey is the key the message was encrypted for; the server rejects it with
// IDENTITY_CHANGED if the recipient has since moved to a new phone.
export async function sendEnvelope(
  token: string, envelope: SendEnvelope & { recipientIdentityKey: string }, operation?: TextRetry | { photoTransferId: string },
): Promise<Envelope> {
  const headers: Record<string, string> = {};
  if (operation && 'photoTransferId' in operation) {
    headers['X-Photo-Transfer-Id'] = operation.photoTransferId;
  } else if (operation) {
    headers['Idempotency-Key'] = operation.id;
    headers['X-Message-Created-At'] = String(operation.createdAt);
  }
  const accepted = await request<Envelope>('POST', '/messages', token, envelope, 201, headers);
  if (!accepted || !Number.isSafeInteger(accepted.id) || accepted.id <= 0 ||
      typeof accepted.senderUserId !== 'string' || !accepted.senderUserId || !Number.isSafeInteger(accepted.senderDeviceId) ||
      accepted.senderDeviceId <= 0 || accepted.recipientUserId !== envelope.recipientUserId ||
      accepted.recipientDeviceId !== envelope.recipientDeviceId || accepted.type !== envelope.type || accepted.content !== envelope.content) {
    throw new Error('Relay did not confirm this message.');
  }
  return accepted;
}

export const RETRY_WINDOW_SECONDS = 86400;
export async function textReplaySupported(token: string): Promise<boolean> {
  try {
    const caps = await request<{ idempotentText?: unknown; retryWindowSeconds?: unknown }>('GET', '/messages/capabilities', token);
    if (caps?.idempotentText === true && caps.retryWindowSeconds === RETRY_WINDOW_SECONDS) return true;
    throw new Error('Unrecognized text retry capabilities');
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) return false;
    throw error;
  }
}

export const pendingEnvelopes = (token: string) =>
  request<(Envelope & { senderUsername?: string | null })[]>('GET', '/messages', token);

export const pendingSenderIdentity = (token: string, id: number) =>
  request<{ identityKey: string }>('GET', `/messages/${id}/sender-identity`, token);

export const acknowledge = (token: string, id: number) => request<void>('DELETE', `/messages/${id}`, token);

// --- moving an account to a new phone (see Backend AccountTransferService) ---

/** Pending messages must be fetched before the old phone may approve a transfer. */
export const PENDING_MESSAGES = 'PENDING_MESSAGES';

export type TransferChallenge = { transferId: string; nonce: string; expiresAt: number };

/** Old phone: starts a transfer. The account is locked until it completes, is cancelled or expires. */
export const transferChallenge = (token: string) =>
  request<TransferChallenge>('POST', '/account/transfer/challenge', token, {});

export async function approveTransfer(token: string, approval: {
  transferId: string; newIdentityKey: string; signature: string; ciphertext: string; receiptHash: string;
}) {
  requireRelayAccess();
  await admission('transfer/approve-history', token, 204, approval);
}

/** Old phone: aborts the transfer and unlocks the account. */
export const cancelTransfer = (token: string) => request<void>('DELETE', '/account/transfer', token);

function transferAccount(value: unknown): value is { userId: string; username: string } {
  return !!value && typeof value === 'object' && 'userId' in value && typeof value.userId === 'string' &&
    uuid.test(value.userId) && 'username' in value && typeof value.username === 'string' && !!value.username;
}

export async function transferHistory(identityKey: string) {
  const archive = accountJson(await admission('transfer/history', null, 200, { identityKey }));
  if (!transferAccount(archive) || !('transferId' in archive) || typeof archive.transferId !== 'string' ||
      !uuid.test(archive.transferId) || !('ciphertext' in archive) || typeof archive.ciphertext !== 'string') {
    throw new Error('Invalid transfer response.');
  }
  const { userId, username, transferId, ciphertext } = archive;
  return { userId, username, transferId, ciphertext };
}

export async function completeTransfer(upload: PublicKeyUpload, transferId: string, receipt: string) {
  const result = accountJson(await admission('transfer/complete-history', null, 200, { upload, transferId, receipt }));
  if (!transferAccount(result)) throw new Error('Invalid transfer response.');
  return result;
}

export async function transferReceipt(transferId: string): Promise<string | null> {
  try {
    const result = accountJson(await admission('transfer/receipt', null, 200, { transferId }));
    if (!result || typeof result !== 'object' || !('receipt' in result) ||
        typeof result.receipt !== 'string' || !/^[0-9a-f]{64}$/.test(result.receipt)) {
      throw new Error('Invalid transfer receipt.');
    }
    return result.receipt;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export const accountStatus = (token: string) => request<unknown>('GET', '/account/status', token);
