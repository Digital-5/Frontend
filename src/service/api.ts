import type { Envelope, PreKeyBundle, PublicKeyUpload, SendEnvelope } from 'signal-protocol-react-lib';
import { getApiUrl } from './config';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const { response, text } = await transport(method, path, token, body);
  if (!response.ok) {
    let message = text;
    try {
      message = JSON.parse(text).message ?? text;
    } catch {
      // not JSON
    }
    throw new ApiError(response.status, message || `HTTP ${response.status}`);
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

export const sendEnvelope = (token: string, envelope: SendEnvelope) =>
  request<Envelope>('POST', '/messages', token, envelope);

export const pendingEnvelopes = (token: string) =>
  request<(Envelope & { senderUsername?: string | null })[]>('GET', '/messages', token);

export const acknowledge = (token: string, id: number) => request<void>('DELETE', `/messages/${id}`, token);

// ---------------------------------------------------------------------------
// Anonymous Credentials & Private Groups API
// ---------------------------------------------------------------------------

export type ServerPublicParamsResponse = {
  v: number;
  auth: { cw: string; i: string };
  profileKey: { cw: string; i: string };
};

export type GroupRosterResponse = {
  groupId: string;
  revision: number;
  members: { uidCiphertext: string; profileKeyCiphertext: string | null; role: 'ADMIN' | 'MEMBER' }[];
};

export type GroupRevisionResponse = {
  groupId: string;
  revision: number;
  deleted: boolean;
};

/** Authenticated: register user's 128-byte ProfileKeyCommitment. */
export const commitProfileKey = (token: string, version: string, commitment: string) =>
  request<void>('PUT', '/credentials/profile-key-commitment', token, { version, commitment });

/** Authenticated: fetch daily time-limited AuthCredential. */
export const fetchAuthCredential = (token: string, day?: number) =>
  request<Record<string, unknown>>(
    'GET',
    day === undefined ? '/credentials/auth' : `/credentials/auth?day=${day}`,
    token,
  );

/** Unauthenticated (NO JWT): fetch server KVAC issuer public parameters. */
export const fetchServerParams = () =>
  request<ServerPublicParamsResponse>('GET', '/credentials/params', null);

/** Unauthenticated (NO JWT): blind issuance of ProfileKeyCredential. */
export const requestProfileKeyCredential = (
  userId: string,
  version: string,
  reqBody: Record<string, string>,
) => request<Record<string, unknown>>('POST', '/credentials/profile-key', null, {
  userId,
  version,
  request: reqBody,
});

/** Unauthenticated (NO JWT): create a private group. */
export const createGroup = (body: {
  groupPublicParams: string;
  auth: Record<string, unknown>;
  members: { presentation: Record<string, string>; role: 'ADMIN' | 'MEMBER' }[];
}) => request<{ groupId: string; revision: number }>('POST', '/groups', null, body);

/** Unauthenticated (NO JWT): fetch encrypted group roster. */
export const fetchGroupMembers = (groupId: string, auth: Record<string, unknown>) =>
  request<GroupRosterResponse>('POST', `/groups/${encodeURIComponent(groupId)}/members/fetch`, null, { auth });

/** Unauthenticated (NO JWT): add a full member with ProfileKeyCredentialPresentation. */
export const addGroupMember = (
  groupId: string,
  body: {
    expectedRevision: number;
    auth: Record<string, unknown>;
    member: Record<string, string>;
    role: 'ADMIN' | 'MEMBER';
  },
) => request<GroupRevisionResponse>('POST', `/groups/${encodeURIComponent(groupId)}/members`, null, body);

/** Unauthenticated (NO JWT): invite a member without their ProfileKey. */
export const inviteGroupMember = (
  groupId: string,
  body: {
    expectedRevision: number;
    auth: Record<string, unknown>;
    uidCiphertext: string;
    role: 'ADMIN' | 'MEMBER';
  },
) => request<GroupRevisionResponse>('POST', `/groups/${encodeURIComponent(groupId)}/invites`, null, body);

/** Unauthenticated (NO JWT): update own ProfileKeyCiphertext / accept invite. */
export const updateGroupProfileKey = (
  groupId: string,
  body: {
    expectedRevision: number;
    auth: Record<string, unknown>;
    profileKey: Record<string, string>;
  },
) => request<GroupRevisionResponse>('PUT', `/groups/${encodeURIComponent(groupId)}/profile-key`, null, body);

/** Unauthenticated (NO JWT): delete target member or leave/decline. */
export const deleteGroupMember = (
  groupId: string,
  body: {
    expectedRevision: number;
    auth: Record<string, unknown>;
    targetUidCiphertext: string;
  },
) => request<GroupRevisionResponse>('DELETE', `/groups/${encodeURIComponent(groupId)}/members`, null, body);
