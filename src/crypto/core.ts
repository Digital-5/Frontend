// Pure crypto operations with string-only inputs and outputs. This module is
// bundled into the background crypto engine (see worker.ts), so it must not
// import anything from React Native.
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import {
  authCredentialResponseFromWire,
  authPresentationToWire,
  buildRequestContext,
  computeProfileKeyCommitment,
  computeProfileKeyVersion,
  createAuthCredentialPresentation,
  createAuthToken,
  createProfileKeyCredentialPresentation,
  createProfileKeyCredentialRequest,
  decrypt,
  decryptProfileKey,
  decryptUid,
  deriveGroupIdentifier,
  deriveGroupPublicParams,
  deriveGroupSecretParams,
  deserializeAuthCredential,
  deserializeIdentity,
  deserializeKemPreKey,
  deserializeMessage,
  deserializeOneTimePreKey,
  deserializeProfileKeyCredential,
  deserializeProfileKeyRequestContext,
  deserializeServerPublicParams,
  deserializeSession,
  deserializeSignedPreKey,
  encrypt,
  encryptUid,
  fingerprint,
  generateGroupMasterKey,
  generateIdentity,
  generateLastResortKemPreKey,
  generateOneTimeKemPreKeys,
  generateOneTimePreKeys,
  generateProfileKey,
  generateSignedPreKey,
  isInitialMessage,
  isOurInitiationPreferred,
  messageType,
  pqxdhInitiate,
  pqxdhRespond,
  profileKeyCiphertextFromBytes,
  profileKeyCommitmentToBytes,
  profileKeyPresentationToWire,
  profileKeyRequestToWire,
  profileKeyResponseFromWire,
  receiveAuthCredential,
  receiveProfileKeyCredential,
  serializeAuthCredential,
  serializeIdentity,
  serializeKemPreKey,
  serializeMessage,
  serializeOneTimePreKey,
  serializeProfileKeyCredential,
  serializeProfileKeyRequestContext,
  serializeServerPublicParams,
  serializeSession,
  serializeSignedPreKey,
  toPublicUpload,
  uidCiphertextFromBytes,
  uidCiphertextToBytes,
} from 'signal-protocol-react-lib';
import type {
  GroupRole,
  InitialMessage,
  PreKeyBundle,
  RatchetMessage,
  Session,
} from 'signal-protocol-react-lib';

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

function outgoing(session: Session, message: RatchetMessage | InitialMessage) {
  return {
    session: serializeSession(session),
    content: serializeMessage(message),
    type: messageType(message),
    fingerprint: fingerprint(session.remoteIdentityKey),
  };
}

export const ops = {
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
    const message = deserializeMessage(p.content);
    if (!isInitialMessage(message)) return { initial: false as const };
    return {
      initial: true as const,
      signedPreKeyId: message.signedPreKeyId,
      kemPreKeyId: message.kemPreKeyId,
      oneTimePreKeyId: message.oneTimePreKeyId,
    };
  },

  async decrypt(p: { session: string; content: string }) {
    const result = await decrypt(deserializeSession(p.session), deserializeMessage(p.content));
    return {
      session: serializeSession(result.session),
      text: decoder.decode(result.plaintext),
      fingerprint: fingerprint(result.session.remoteIdentityKey),
    };
  },

  async respond(p: { identity: string; signedPreKey: string; kemPreKey: string; oneTimePreKey?: string; content: string }) {
    const identity = deserializeIdentity(p.identity);
    const message = deserializeMessage(p.content);
    if (!isInitialMessage(message)) throw new Error('RATCHET message without a session');
    const result = await pqxdhRespond(
      identity,
      {
        signedPreKey: deserializeSignedPreKey(p.signedPreKey),
        kemPreKey: deserializeKemPreKey(p.kemPreKey),
        oneTimePreKey: p.oneTimePreKey ? deserializeOneTimePreKey(p.oneTimePreKey) : undefined,
      },
      message,
    );
    return {
      session: serializeSession(result.session),
      text: decoder.decode(result.plaintext),
      fingerprint: fingerprint(result.session.remoteIdentityKey),
      ourInitiationPreferred: isOurInitiationPreferred(identity.publicKey, message.identityKey),
      usedOneTimePreKeyId: result.usedOneTimePreKeyId,
      usedOneTimeKemPreKeyId: result.usedOneTimeKemPreKeyId,
    };
  },

  // -------------------------------------------------------------------------
  // Private Groups & Anonymous Credentials (Ristretto255 KVAC)
  // -------------------------------------------------------------------------

  async parseServerPublicParams(p: {
    auth: { cw: string; i: string };
    profileKey: { cw: string; i: string };
  }) {
    return serializeServerPublicParams({
      version: 1,
      auth: { cw: fromB64(p.auth.cw), i: fromB64(p.auth.i) },
      profileKey: { cw: fromB64(p.profileKey.cw), i: fromB64(p.profileKey.i) },
    });
  },

  async newProfileKey(_args: object) {
    return toB64(generateProfileKey());
  },

  async profileKeyCommitment(p: { uid: string; profileKey: string }) {
    const commitment = computeProfileKeyCommitment(p.uid, fromB64(p.profileKey));
    return {
      version: computeProfileKeyVersion(commitment),
      commitment: toB64(profileKeyCommitmentToBytes(commitment)),
    };
  },

  async verifyAuthCredential(p: {
    serverPublic: string;
    uid: string;
    response: Record<string, unknown>;
  }) {
    const cred = receiveAuthCredential(
      deserializeServerPublicParams(p.serverPublic),
      p.uid,
      authCredentialResponseFromWire(p.response),
    );
    return serializeAuthCredential(cred);
  },

  async createProfileKeyRequest(p: { uid: string; profileKey: string }) {
    const ctx = createProfileKeyCredentialRequest(p.uid, fromB64(p.profileKey));
    return {
      context: serializeProfileKeyRequestContext(ctx),
      request: profileKeyRequestToWire(ctx.request),
    };
  },

  async finishProfileKeyCredential(p: {
    serverPublic: string;
    context: string;
    response: Record<string, unknown>;
  }) {
    const cred = receiveProfileKeyCredential(
      deserializeServerPublicParams(p.serverPublic),
      deserializeProfileKeyRequestContext(p.context),
      profileKeyResponseFromWire(p.response),
    );
    return serializeProfileKeyCredential(cred);
  },

  async createGroup(p: {
    serverPublic: string;
    authCredential: string;
    members: { profileKeyCredential: string; role: GroupRole }[];
  }) {
    const serverPub = deserializeServerPublicParams(p.serverPublic);
    const gmk = generateGroupMasterKey();
    const secret = deriveGroupSecretParams(gmk);
    const groupPub = deriveGroupPublicParams(secret);
    const groupId = deriveGroupIdentifier(groupPub);
    const ctx = buildRequestContext('CREATE_GROUP', groupId, 0);

    const authPres = createAuthCredentialPresentation(
      serverPub,
      secret,
      deserializeAuthCredential(p.authCredential),
      ctx,
    );
    const members = p.members.map((m) => ({
      presentation: profileKeyPresentationToWire(
        createProfileKeyCredentialPresentation(
          serverPub,
          secret,
          deserializeProfileKeyCredential(m.profileKeyCredential),
          ctx,
        ),
      ),
      role: m.role,
    }));
    return {
      groupMasterKey: toB64(gmk),
      groupPublicParams: toB64(groupPub),
      groupId,
      auth: authPresentationToWire(authPres),
      members,
    };
  },

  async groupAuthPresentation(p: {
    serverPublic: string;
    groupMasterKey: string;
    authCredential: string;
    action: string;
    groupId: string;
    expectedRevision: number;
    payloadB64?: string;
  }) {
    const serverPub = deserializeServerPublicParams(p.serverPublic);
    const secret = deriveGroupSecretParams(fromB64(p.groupMasterKey));
    const ctx = buildRequestContext(
      p.action,
      p.groupId,
      p.expectedRevision,
      p.payloadB64 ? fromB64(p.payloadB64) : new Uint8Array(0),
    );
    const pres = createAuthCredentialPresentation(
      serverPub,
      secret,
      deserializeAuthCredential(p.authCredential),
      ctx,
    );
    return {
      auth: authPresentationToWire(pres),
      selfUidCiphertext: toB64(uidCiphertextToBytes(pres.uidCiphertext)),
    };
  },

  async groupProfileKeyPresentation(p: {
    serverPublic: string;
    groupMasterKey: string;
    profileKeyCredential: string;
    action: string;
    groupId: string;
    expectedRevision: number;
    payloadB64?: string;
  }) {
    const serverPub = deserializeServerPublicParams(p.serverPublic);
    const secret = deriveGroupSecretParams(fromB64(p.groupMasterKey));
    const ctx = buildRequestContext(
      p.action,
      p.groupId,
      p.expectedRevision,
      p.payloadB64 ? fromB64(p.payloadB64) : new Uint8Array(0),
    );
    const pres = createProfileKeyCredentialPresentation(
      serverPub,
      secret,
      deserializeProfileKeyCredential(p.profileKeyCredential),
      ctx,
    );
    return {
      presentation: profileKeyPresentationToWire(pres),
      uidCiphertext: toB64(uidCiphertextToBytes(pres.uidCiphertext)),
    };
  },

  async encryptGroupUid(p: { groupMasterKey: string; uid: string }) {
    const secret = deriveGroupSecretParams(fromB64(p.groupMasterKey));
    const groupPub = deriveGroupPublicParams(secret);
    return {
      groupId: deriveGroupIdentifier(groupPub),
      uidCiphertext: toB64(uidCiphertextToBytes(encryptUid(secret, p.uid))),
    };
  },

  async decryptGroupMembers(p: {
    groupMasterKey: string;
    members: { uidCiphertext: string; profileKeyCiphertext: string | null; role: GroupRole }[];
  }) {
    const secret = deriveGroupSecretParams(fromB64(p.groupMasterKey));
    const groupId = deriveGroupIdentifier(deriveGroupPublicParams(secret));
    const out: { uid: string; role: GroupRole; profileKey: string | null; invited: boolean }[] = [];
    for (const m of p.members) {
      try {
        const uid = decryptUid(secret, uidCiphertextFromBytes(fromB64(m.uidCiphertext)));
        let profileKey: string | null = null;
        if (m.profileKeyCiphertext) {
          profileKey = toB64(
            decryptProfileKey(secret, uid, profileKeyCiphertextFromBytes(fromB64(m.profileKeyCiphertext))),
          );
        }
        out.push({ uid, role: m.role, profileKey, invited: profileKey === null });
      } catch {
        // Ignore entries failing deterministic verification per paper §1/§5.10
      }
    }
    return { groupId, members: out };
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
