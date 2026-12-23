import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/ciphers/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { fromByteArray, toByteArray } from 'base64-js';
import { randomBytes } from './secureRandom';

// The QR is a private, local channel. Neither the QR nor its key belongs in a relay request.
export type TransferTarget = { identityKey: string; secret: string };
type Context = { userId: string; username: string; transferId: string };
const prefix = 'd5-transfer:2:';
const maxBytes = 8 * 1024 * 1024;
const overhead = 24 + 16 + 32; // nonce, authentication tag, receipt

export const newTransferSecret = () => fromByteArray(randomBytes(32));
export const transferQr = ({ identityKey, secret }: TransferTarget) => `${prefix}${identityKey}:${secret}`;

export function parseTransferQr(data: string): TransferTarget | null {
  if (!data.startsWith(prefix) || data.length !== prefix.length + 89) return null;
  const [identityKey, secret] = data.slice(prefix.length).split(':');
  if (!/^B[Q-Za-f][A-Za-z0-9+/]{42}$/.test(identityKey) ||
      !/^[A-Za-z0-9+/]{43}=$/.test(secret) || fromByteArray(toByteArray(secret)) !== secret) return null;
  return { identityKey, secret };
}

export function safetyCode(target: TransferTarget) {
  const digest = sha256(utf8ToBytes(transferQr(target)));
  const view = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  return [0, 2, 4, 6].map(offset => String(view.getUint16(offset)).padStart(5, '0')).join(' ');
}

function cipher(target: TransferTarget, context: Context, nonce: Uint8Array) {
  const aad = JSON.stringify(['D5:history', 2, context.userId, context.username, context.transferId, target.identityKey]);
  return xchacha20poly1305(toByteArray(target.secret), nonce, utf8ToBytes(aad));
}

export function sealHistory(target: TransferTarget, context: Context, history: Uint8Array) {
  if (!history.length || history.length > maxBytes) throw new Error('Chat history must fit within 8 MiB.');
  const proof = randomBytes(32);
  const nonce = randomBytes(24);
  const sealed = concatBytes(nonce, cipher(target, context, nonce).encrypt(concatBytes(proof, history)));
  return {
    ciphertext: fromByteArray(sealed), digest: bytesToHex(sha256(sealed)),
    receipt: bytesToHex(proof), receiptHash: bytesToHex(sha256(proof)),
  };
}

export function openHistory(target: TransferTarget, context: Context & { ciphertext: string }) {
  const { ciphertext } = context;
  if (typeof ciphertext !== 'string' || ciphertext.length > 4 * Math.ceil((maxBytes + overhead) / 3)) {
    throw new Error('Invalid chat archive.');
  }
  const sealed = toByteArray(ciphertext);
  if (sealed.length <= overhead || sealed.length > maxBytes + overhead || fromByteArray(sealed) !== ciphertext) {
    throw new Error('Invalid chat archive.');
  }
  const plaintext = cipher(target, context, sealed.subarray(0, 24)).decrypt(sealed.subarray(24));
  return { receipt: bytesToHex(plaintext.subarray(0, 32)), history: plaintext.subarray(32) };
}
