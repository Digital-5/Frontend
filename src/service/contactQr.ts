export const CONTACT_QR_PREFIX = 'd5:contact:v1?';

const USERNAME_RE = /^[a-z0-9]{4,30}$/;
const SAFETY_HEX_RE = /^[0-9a-f]{60}$/;

export type ContactQrPayload = {
  username: string;
  safetyNumber?: string;
};

/** Encodes a D5 contact QR payload containing the username and optional safety number. */
export function encodeContactQr(username: string, safetyNumber?: string): string {
  const normalizedUsername = username.trim().toLowerCase();
  if (!USERNAME_RE.test(normalizedUsername)) {
    throw new Error('Invalid username for contact QR code.');
  }
  let result = `${CONTACT_QR_PREFIX}u=${normalizedUsername}`;
  if (safetyNumber) {
    const hex = safetyNumber.replace(/\s+/g, '').toLowerCase();
    if (SAFETY_HEX_RE.test(hex)) {
      result += `&fp=${hex}`;
    }
  }
  return result;
}

/** Parses a scanned D5 contact QR payload, or returns null for non-contact or malformed codes. */
export function parseContactQr(raw: string): ContactQrPayload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(CONTACT_QR_PREFIX)) return null;

  const query = trimmed.slice(CONTACT_QR_PREFIX.length);
  const params: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    const rawKey = eq === -1 ? part : part.slice(0, eq);
    const rawVal = eq === -1 ? '' : part.slice(eq + 1);
    try {
      const key = decodeURIComponent(rawKey);
      const val = decodeURIComponent(rawVal);
      params[key] = val;
    } catch {
      return null;
    }
  }

  const username = (params.u ?? '').trim().toLowerCase();
  if (!USERNAME_RE.test(username)) return null;

  if (Object.prototype.hasOwnProperty.call(params, 'fp')) {
    const fp = params.fp;
    if (!/^[0-9a-f]{60}$/i.test(fp)) return null;
    const groups = fp.toLowerCase().match(/.{5}/g);
    const safetyNumber = groups ? groups.join(' ') : undefined;
    return { username, ...(safetyNumber ? { safetyNumber } : {}) };
  }

  return { username };
}
