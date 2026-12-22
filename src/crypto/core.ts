// Pure crypto operations with string-only inputs and outputs. This module is
// bundled into the background crypto engine (see worker.ts), so it must not
// import anything from React Native.
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
  createAuthToken,
  decrypt,
  DecryptionFailedError, InvalidSerializedStateError,
  deserializeIdentity,
  deserializeKemPreKey,
  deserializeMessage,
  deserializeOneTimePreKey,
  deserializeSession,
  deserializeSignedPreKey,
  encodeEC, ENCODE_EC_LENGTH, ENCODE_EC_PREFIX,
  encrypt,
  fingerprint,
  generateIdentity,
  generateLastResortKemPreKey,
  generateOneTimeKemPreKeys,
  generateOneTimePreKeys,
  generateSignedPreKey,
  isInitialMessage,
  messageType,
  pqxdhInitiate,
  pqxdhRespond,
  serializeIdentity,
  serializeKemPreKey,
  serializeMessage,
  serializeOneTimePreKey,
  serializeSession,
  serializeSignedPreKey,
  signBytes,
  toPublicUpload,
  UInt8ArrayToHexString,
} from 'signal-protocol-react-lib';
import type { InitialMessage, PreKeyBundle, RatchetMessage, Session } from 'signal-protocol-react-lib';

export type StoredKey = { id: number; value: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function peerIdentity(raw: Uint8Array) {
  return { fingerprint: fingerprint(raw), remoteIdentityKey: toB64(encodeEC(raw)) };
}

function outgoing(session: Session, message: RatchetMessage | InitialMessage) {
  return {
    session: serializeSession(session),
    content: serializeMessage(message),
    type: messageType(message),
    ...peerIdentity(session.remoteIdentityKey),
  };
}

// Preserve explicit protocol rejections across the WebView as data. Storage,
// engine and unexpected failures still reject the call and must be retried.
function readMessage(content: string) {
  try { return deserializeMessage(content); } catch (e) {
    if (e instanceof InvalidSerializedStateError) return null;
    throw e;
  }
}
function decryptionFailure(e: unknown) {
  if (e instanceof DecryptionFailedError) return null;
  throw e;
}

export const ops = {
  async sessionPeer({ session }: { session: string }) {
    const peer = deserializeSession(session);
    return { ...peerIdentity(peer.remoteIdentityKey), pending: !!peer.pendingPreKey };
  },

  async bundlePeer({ identityKey }: { identityKey: string }) {
    const bytes = fromB64(identityKey);
    if (bytes.length !== ENCODE_EC_LENGTH || bytes[0] !== ENCODE_EC_PREFIX || toB64(bytes) !== identityKey) {
      throw new Error('Invalid recipient identity key');
    }
    return peerIdentity(bytes.subarray(1));
  },
  async register({ oneTimeCount }: { oneTimeCount: number }) {
    const identity = generateIdentity();
    const spk = generateSignedPreKey(identity, 1);
    const lastResort = await generateLastResortKemPreKey(identity, 1);
    const otks = generateOneTimePreKeys(2, oneTimeCount);
    const kemOtks = await generateOneTimeKemPreKeys(identity, 2, oneTimeCount);
    return {
      identity: serializeIdentity(identity),
      signedPreKey: { id: spk.id, value: serializeSignedPreKey(spk) } as StoredKey,
      lastResort: { id: lastResort.id, value: serializeKemPreKey(lastResort) } as StoredKey,
      oneTimePreKeys: otks.map((k): StoredKey => ({ id: k.id, value: serializeOneTimePreKey(k) })),
      oneTimeKemPreKeys: kemOtks.map((k): StoredKey => ({ id: k.id, value: serializeKemPreKey(k) })),
      upload: toPublicUpload(identity, spk, lastResort, otks, kemOtks),
    };
  },

  async oneTimes(p: {
    identity: string; signedPreKey: string; lastResort: string;
    ecStart: number; ecCount: number; kemStart: number; kemCount: number;
  }) {
    const identity = deserializeIdentity(p.identity);
    const otks = generateOneTimePreKeys(p.ecStart, p.ecCount);
    const kemOtks = await generateOneTimeKemPreKeys(identity, p.kemStart, p.kemCount);
    const upload = toPublicUpload(
      identity, deserializeSignedPreKey(p.signedPreKey), deserializeKemPreKey(p.lastResort), otks, kemOtks);
    return {
      oneTimePreKeys: otks.map((k): StoredKey => ({ id: k.id, value: serializeOneTimePreKey(k) })),
      oneTimeKemPreKeys: kemOtks.map((k): StoredKey => ({ id: k.id, value: serializeKemPreKey(k) })),
      upload: { oneTimePreKeys: upload.oneTimePreKeys, oneTimeKemPreKeys: upload.oneTimeKemPreKeys },
    };
  },

  // This phone's own safety number: the same fingerprint contacts see for us.
  async ownFingerprint(p: { identity: string }) {
    return fingerprint(deserializeIdentity(p.identity).publicKey);
  },

  // Approves moving the account to a new phone: XEdDSA over the server's exact payload.
  async signTransfer(p: { identity: string; payload: string }) {
    const identity = deserializeIdentity(p.identity);
    const hex = signBytes(UInt8ArrayToHexString(identity.privateKey), encoder.encode(p.payload));
    const signature = new Uint8Array(hex.length / 2);
    for (let i = 0; i < signature.length; i++) signature[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return toB64(signature);
  },

  async authToken(p: { identity: string; userId: string; ttlSeconds: number }) {
    return createAuthToken(deserializeIdentity(p.identity), p.userId, undefined, p.ttlSeconds);
  },

  async initiate(p: { identity: string; bundle: PreKeyBundle; text: string }) {
    const started = await pqxdhInitiate(deserializeIdentity(p.identity), p.bundle, encoder.encode(p.text));
    return outgoing(started.session, started.initialMessage);
  },

  async encrypt(p: { session: string; text: string }) {
    const result = await encrypt(deserializeSession(p.session), encoder.encode(p.text));
    return outgoing(result.session, result.message);
  },

  async inspect(p: { content: string }) {
    const message = readMessage(p.content);
    if (!message) return null;
    if (!isInitialMessage(message)) return { initial: false as const };
    return {
      initial: true as const,
      signedPreKeyId: message.signedPreKeyId,
      kemPreKeyId: message.kemPreKeyId,
      oneTimePreKeyId: message.oneTimePreKeyId,
    };
  },

  async decrypt(p: { session: string; content: string }) {
    const message = readMessage(p.content);
    if (!message) return null;
    const result = await decrypt(deserializeSession(p.session), message).catch(decryptionFailure);
    if (!result) return null;
    return {
      session: serializeSession(result.session),
      text: decoder.decode(result.plaintext),
      fingerprint: fingerprint(result.session.remoteIdentityKey),
    };
  },

  async respond(p: { identity: string; signedPreKey: string; kemPreKey: string; oneTimePreKey?: string; content: string }) {
    const message = deserializeMessage(p.content);
    if (!isInitialMessage(message)) throw new Error('RATCHET message without a session');
    const result = await pqxdhRespond(
      deserializeIdentity(p.identity),
      {
        signedPreKey: deserializeSignedPreKey(p.signedPreKey),
        kemPreKey: deserializeKemPreKey(p.kemPreKey),
        oneTimePreKey: p.oneTimePreKey ? deserializeOneTimePreKey(p.oneTimePreKey) : undefined,
      },
      message,
    ).catch(decryptionFailure);
    if (!result) return null;
    return {
      session: serializeSession(result.session),
      text: decoder.decode(result.plaintext),
      fingerprint: fingerprint(result.session.remoteIdentityKey),
      usedOneTimePreKeyId: result.usedOneTimePreKeyId,
      usedOneTimeKemPreKeyId: result.usedOneTimeKemPreKeyId,
    };
  },

  // At-rest encryption for chat history and contacts.
  async newVaultKey(_args: object) {
    return toB64(crypto.getRandomValues(new Uint8Array(32)));
  },

  async seal(p: { key: string; plaintext: string }) {
    const nonce = crypto.getRandomValues(new Uint8Array(24));
    const ct = xchacha20poly1305(fromB64(p.key), nonce).encrypt(encoder.encode(p.plaintext));
    const out = new Uint8Array(nonce.length + ct.length);
    out.set(nonce);
    out.set(ct, nonce.length);
    return toB64(out);
  },

  async open(p: { key: string; data: string }) {
    const raw = fromB64(p.data);
    return decoder.decode(xchacha20poly1305(fromB64(p.key), raw.subarray(0, 24)).decrypt(raw.subarray(24)));
  },
};

export type CryptoOps = typeof ops;
export type OpName = keyof CryptoOps;
