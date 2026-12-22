import type { FetchRequestInit } from 'expo/fetch';
import { accountInactive, ApiError, IDENTITY_CHANGED, requireRelayAccess } from './api';
import { getApiUrl } from './config';

export type PhotoStatus = {
  expiresAt: number;
  state: 'QUEUED' | 'DELIVERED' | 'EXPIRED';
  receipt: string | null;
};

type PhotoRequest = Pick<FetchRequestInit, 'method' | 'body'> & { headers?: Record<string, string> };

async function request<T>(
  token: string, path: string, options: PhotoRequest, read: (response: Response) => T | Promise<T>,
): Promise<T> {
  requireRelayAccess();
  const controller = new AbortController();
  const init = {
    ...options,
    signal: controller.signal,
    headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-cache, no-store', ...options.headers },
    credentials: 'omit', redirect: 'error', cache: 'no-store',
  } as const;
  async function run() {
    // Load the native streaming transport only when a photo request is made.
    const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
    const response = await fetch(`${getApiUrl()}/photos/${path}`, init);
    if (controller.signal.aborted) throw new ApiError(0, 'Photo request timed out');
    if (!response.ok) {
      let code: string | undefined;
      if (response.status === 409 || response.status === 403) {
        try {
          const body = await readBounded(response, 4096);
          const reason = JSON.parse(new TextDecoder().decode(body)).code;
          if (response.status === 409 && reason === IDENTITY_CHANGED) code = IDENTITY_CHANGED;
          if (response.status === 403 && reason === 'ACCOUNT_INACTIVE') code = reason;
        } catch { /* Unrecognized error body: never display it. */ }
      }
      if (code === 'ACCOUNT_INACTIVE') throw accountInactive();
      throw new ApiError(response.status, `HTTP ${response.status}`, { code });
    }
    return read(response);
  }

  // Some native body reads do not settle on abort. Race the whole operation,
  // not just fetch (which resolves as soon as the headers arrive).
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiError(0, 'Photo request timed out')), 12_000);
  });
  try {
    return await Promise.race([run(), deadline]);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, 'Photo request failed');
  } finally {
    clearTimeout(timer);
    // Stop the transfer on failures and discard unread capability/receipt bodies.
    controller.abort();
  }
}

async function readStatus(response: Response): Promise<PhotoStatus> {
  const value: Partial<PhotoStatus> | null = await response.json();
  const { expiresAt, state, receipt } = value ?? {};
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt) ||
      (state !== 'QUEUED' && state !== 'DELIVERED' && state !== 'EXPIRED') ||
      (receipt !== null && typeof receipt !== 'string')) {
    throw new ApiError(0, 'Invalid photo status');
  }
  return { expiresAt, state, receipt };
}

const noBody = () => undefined;

export function enablePhotos(token: string): Promise<void> {
  return request(token, 'capability', { method: 'PUT' }, noBody);
}

export function uploadPhoto(
  token: string, recipient: string, transfer: string, bytes: Uint8Array, receiptHash: string, recipientIdentityKey: string,
): Promise<PhotoStatus> {
  return request(token, `${encodeURIComponent(transfer)}?recipient=${encodeURIComponent(recipient)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Receipt-Hash': receiptHash,
      'X-Recipient-Identity-Key': recipientIdentityKey, 'X-Photo-Staged': 'true' },
    body: new Uint8Array(bytes).buffer,
  }, readStatus);
}

export function photoStatus(token: string, transfer: string): Promise<PhotoStatus> {
  return request(token, `${encodeURIComponent(transfer)}/status`, { method: 'GET' }, readStatus);
}

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

async function readBounded(response: Response, maximum: number): Promise<Uint8Array> {
  const tooLarge = () => new ApiError(413, 'Photo is too large');
  if (Number(response.headers.get('Content-Length')) > maximum) throw tooLarge();
  if (!response.body) return new Uint8Array(0);

  // Never use arrayBuffer() here: Content-Length can be absent or incorrect.
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maximum);
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return used === bytes.length ? bytes : bytes.slice(0, used);
      if (value.byteLength > bytes.length - used) throw tooLarge();
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export function downloadPhoto(token: string, transfer: string): Promise<Uint8Array> {
  return request(token, encodeURIComponent(transfer), {
    method: 'GET', headers: { Accept: 'application/octet-stream' },
  }, r => readBounded(r, MAX_PHOTO_BYTES));
}

export function ackPhoto(token: string, transfer: string, proof: string): Promise<void> {
  return request(token, `${encodeURIComponent(transfer)}/receipt`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ receipt: proof }),
  }, noBody);
}
