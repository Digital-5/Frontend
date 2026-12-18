import type { Envelope, PreKeyBundle, PublicKeyUpload, SendEnvelope } from 'signal-protocol-react-lib';
import { getApiUrl } from './config';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${getApiUrl()}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, `Cannot reach server at ${getApiUrl()}`);
  }

  const text = await response.text();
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

// The register endpoint returns the UUID as a bare string.
export async function register(username: string, upload: PublicKeyUpload): Promise<string> {
  const response = await fetch(`${getApiUrl()}/account/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, ...upload }),
  }).catch(() => {
    throw new ApiError(0, `Cannot reach server at ${getApiUrl()}`);
  });
  const text = await response.text();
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

export const uploadOneTimes = (
  token: string,
  upload: Pick<PublicKeyUpload, 'oneTimePreKeys' | 'oneTimeKemPreKeys'>,
) => request<void>('POST', '/keys/one-time', token, upload);

export const fetchBundle = (token: string, userId: string, deviceId: number) =>
  request<PreKeyBundle>('GET', `/keys/${encodeURIComponent(userId)}/${deviceId}/bundle`, token);

export const sendEnvelope = (token: string, envelope: SendEnvelope) =>
  request<Envelope>('POST', '/messages', token, envelope);

export const pendingEnvelopes = (token: string) => request<Envelope[]>('GET', '/messages', token);

export const acknowledge = (token: string, id: number) => request<void>('DELETE', `/messages/${id}`, token);
