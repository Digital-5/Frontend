import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { fromByteArray, toByteArray } from 'base64-js';
import { checkPhotoJpeg, MAX_CIPHERTEXT, MAX_JPEG } from './PhotoJpeg';

export type PhotoDescriptor = {
  v: 1;
  kind: 'photo';
  id: string;
  transfer: string;
  key: string;
  proof: string;
  expiresAt: number;
};

export const PHOTO_PREFIX = 'D5:photo:';
const TEXT_PREFIX = 'D5:text:';
const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// 32 bytes: 42 full sextets, then four significant bits and two zero pad bits.
const KEY = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

function uuid4(id: unknown): id is string {
  return typeof id === 'string' && id.length === 36 && UUID4.test(id);
}

function checked(d: unknown): PhotoDescriptor {
  if (d === null || typeof d !== 'object' || Object.keys(d).length !== 7) throw new Error('Invalid photo descriptor');
  const { v, kind, id, transfer, key, proof, expiresAt } = d as Partial<PhotoDescriptor>;
  if (v !== 1 || kind !== 'photo' || !uuid4(id) || !uuid4(transfer) ||
      typeof key !== 'string' || key.length !== 44 || !KEY.test(key) ||
      typeof proof !== 'string' || proof.length !== 64 || !/^[0-9a-f]+$/.test(proof) ||
      typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw new Error('Invalid photo descriptor');
  }
  return { v, kind, id, transfer, key, proof, expiresAt };
}

/** Secret-bearing plaintext for the E2EE message channel only. Never log, preview or notify with it. */
export function encodePhoto(d: PhotoDescriptor): string {
  return PHOTO_PREFIX + JSON.stringify(checked(d));
}

export function decodePhoto(text: string): PhotoDescriptor | null {
  if (typeof text !== 'string' || text.length > 512 || !text.startsWith(PHOTO_PREFIX)) return null;
  try {
    const d = checked(JSON.parse(text.slice(PHOTO_PREFIX.length)));
    // A single wire spelling also rejects duplicate keys (lost during JSON.parse).
    return encodePhoto(d) === text ? d : null;
  } catch {
    return null;
  }
}

/** Apply exactly once to outbound user text, never to encodePhoto's result. */
export function escapePhotoText(text: string): string {
  return text.startsWith(PHOTO_PREFIX) || text.startsWith(TEXT_PREFIX) ? TEXT_PREFIX + text : text;
}

/** Dispatch decodePhoto on the original wire text first. For previews/fallback, use this
 * result, NEVER the raw text (even on parse failure). Never dispatch the result again. */
export function unescapePhotoText(text: string): string {
  if (text.startsWith(PHOTO_PREFIX)) return '[Photo]';
  return text.startsWith(TEXT_PREFIX) ? text.slice(TEXT_PREFIX.length) : text;
}

function randomBytes(length: number): Uint8Array {
  // react-native-get-random-values 1.11 falls back to Math.random in legacy remote debugging.
  const rn = globalThis as typeof globalThis & { __DEV__?: boolean; RN$Bridgeless?: boolean; nativeCallSyncHook?: unknown };
  if (rn.__DEV__ && rn.navigator?.product === 'ReactNative' && rn.RN$Bridgeless !== true && rn.nativeCallSyncHook === undefined) {
    throw new Error('Secure photo randomness unavailable in remote debugger');
  }
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function newPhotoId(): string {
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytesToHex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// AAD = UTF-8 JSON array. Ordered, delimited fields; no ID normalization.
// Expiry comes from the relay *after* upload. It belongs to the ratchet envelope, not the blob.
function aad(id: string, transfer: string, sender: string, recipient: string, proof: string): Uint8Array {
  if (!uuid4(id) || !uuid4(transfer) || typeof sender !== 'string' || !sender ||
      typeof recipient !== 'string' || !recipient) throw new Error('Invalid photo context');
  return utf8ToBytes(JSON.stringify(['D5:photo', 1, sender, recipient, id, transfer, proof]));
}

export function sealPhoto(jpeg: string, id: string, transfer: string, sender: string, recipient: string) {
  if (typeof jpeg !== 'string' || jpeg.length === 0 || jpeg.length % 4 !== 0 ||
      jpeg.length > 4 * Math.ceil(MAX_JPEG / 3)) throw new Error('Invalid photo base64');
  const plaintext = toByteArray(jpeg);
  // base64-js accepts URL-safe aliases and nonzero pad bits: require a canonical round trip.
  checkPhotoJpeg(plaintext);
  if (fromByteArray(plaintext) !== jpeg) throw new Error('Invalid photo base64');
  const key = randomBytes(32);
  const nonce = randomBytes(24);
  const rawProof = randomBytes(32);
  const proof = bytesToHex(rawProof);
  const cipher = xchacha20poly1305(key, nonce, aad(id, transfer, sender, recipient, proof));
  return {
    ciphertext: concatBytes(nonce, cipher.encrypt(plaintext)), key: fromByteArray(key),
    proof, receiptHash: bytesToHex(sha256(rawProof)),
  };
}

export function openPhoto(ciphertext: Uint8Array, d: PhotoDescriptor, sender: string, recipient: string): string {
  if (!(ciphertext instanceof Uint8Array) || ciphertext.length <= 40 || ciphertext.length > MAX_CIPHERTEXT) {
    throw new Error('Invalid photo ciphertext');
  }
  const { key, id, transfer, proof } = checked(d);
  const cipher = xchacha20poly1305(toByteArray(key), ciphertext.subarray(0, 24), aad(id, transfer, sender, recipient, proof));
  const plaintext = cipher.decrypt(ciphertext.subarray(24));
  checkPhotoJpeg(plaintext);
  return fromByteArray(plaintext);
}
