import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const scriptRequire = createRequire(import.meta.url);
let signalMod;
try {
  signalMod = scriptRequire('signal-protocol-react-lib');
} catch {
  signalMod = scriptRequire('../../SignalProtocolReactLib/dist/index.js');
}
export const signal = signalMod;
export const jpeg = readFileSync(join(root, 'assets/profile.jpeg'), 'base64');

// Metro normally resolves these TS modules. Keep each device's module singletons
// (including cached sessions and job queues) separate without booting React Native.
function modules(adapters = {}) {
  const cache = new Map();
  function load(filename) {
    if (cache.has(filename)) return cache.get(filename);
    const source = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const exports = {};
    cache.set(filename, exports);
    const require = createRequire(filename);
    compileFunction(source, ['require', 'exports'], { filename })(id => {
      if (Object.hasOwn(adapters, id)) return adapters[id];
      if (id === 'signal-protocol-react-lib') return signal;
      if (id.startsWith('.')) return load(join(dirname(filename), id + '.ts'));
      return require(id);
    }, exports);
    return exports;
  }
  return path => load(join(root, 'src', path + '.ts'));
}
export const { ops } = modules()('crypto/core');
export const { CHUNK_SIZE } = modules()('service/ChunkedValue');
export const { decodePhoto, openPhoto } = modules()('service/PhotoProtocol');

// Synthetic, single-use codes belong only to this in-memory relay.
export function testInvite(relay) {
  const code = randomBytes(32).toString('base64url');
  (relay.invitations ??= new Set()).add(code);
  return code;
}

export function device(userId, publicKeys, relay, photos) {
  const local = new Map(), secure = new Map();
  const inbox = [], sent = [], receivedPhotos = [];
  const { ApiError, IDENTITY_CHANGED, hasCode, TRANSFER_IN_PROGRESS } = modules({ './config': {} })('service/api');
  const encryptions = [], faults = {};
  const accountAccess = async token => {
    assert(publicKeys.has(userId) && typeof token === 'string' && token.length > 0, 'Expected a member token');
    return { status: 1, canUseApp: true, canInvite: true, canClaimInvite: false, mode: 'ENFORCED' };
  };
  const launch = () => modules({
    '../crypto/engine': { call: async (op, args) => {
      const result = await ops[op](args);
      if (op === 'initiate' || op === 'encrypt') encryptions.push(op);
      // Observe the recipient's authenticated plaintext, not the sender's copy.
      if (result && (op === 'respond' || op === 'decrypt')) {
        const descriptor = decodePhoto(result.text);
        if (descriptor) receivedPhotos.push(descriptor);
      }
      return result;
    } },
    './config': { DEVICE_ID: 1, getApiUrl: () => relay.base ?? 'fixture' },
    './LocalStore': {
      read: async (k, fallback) => local.has(k) ? local.get(k) : fallback,
      peek: k => local.get(k), write: async (k, v) => { faults.beforeWrite?.(k, v); local.set(k, globalThis.structuredClone(v)); },
    },
    './StoreKeys': {
      getValue: async k => secure.get(k) ?? null,
      saveValue: async (k, v) => { faults.beforeSave?.(k, v); secure.set(k, v); }, deleteValue: async k => { secure.delete(k); },
    },
    './api': {
      ApiError, IDENTITY_CHANGED, hasCode, TRANSFER_IN_PROGRESS,
      textReplaySupported: async () => relay.probe ? relay.probe() : true, RETRY_WINDOW_SECONDS: 86400,
      register: async (_name, upload, inviteCode, registrationId) => {
        assert(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(registrationId), 'Expected a registration UUID');
        assert(relay.invitations?.delete(inviteCode), 'Expected an unused fixture invitation');
        publicKeys.set(userId, upload);
        return userId;
      },
      accountAccess,
      createInvitation: async token => {
        await accountAccess(token);
        return { inviteCode: testInvite(relay), expiresAt: Date.now() + 86400_000,
          revocationSecret: randomBytes(32).toString('base64url') };
      },
      fetchBundle: async (_token, peer) => {
        const { identityKey, signedPreKey, oneTimePreKeys, oneTimeKemPreKeys } = publicKeys.get(peer);
        return { identityKey, signedPreKey, oneTimePreKey: oneTimePreKeys.shift(),
          kemPreKey: { ...oneTimeKemPreKeys.shift(), lastResort: false } };
      },
      sendEnvelope: async (_token, msg, metadata) => {
        const request = JSON.stringify([msg, metadata]);
        const keyed = typeof metadata?.id === 'string' && Number.isSafeInteger(metadata.createdAt);
        relay.attempts?.push(request);
        if (relay.reject) throw new ApiError(...relay.reject);
        if (publicKeys.get(msg.recipientUserId).identityKey !== msg.recipientIdentityKey) {
          throw new ApiError(409, 'Moved', { code: IDENTITY_CHANGED });
        }
        if (keyed && relay.accepted?.has(request)) return relay.accepted.get(request);
        const envelope = { ...msg, id: ++relay.sequence, senderUserId: userId, senderDeviceId: 1 };
        relay.inboxes.get(msg.recipientUserId).push(envelope);
        sent.push(envelope);
        if (keyed) relay.accepted?.set(request, envelope);
        if (relay.drop) { relay.drop = false; throw new Error('lost response'); }
        return envelope;
      },
      pendingSenderIdentity: async (_token, id) => {
        const e = inbox.find(row => row.id === id && row.type === 'INITIAL');
        if (!e) throw new ApiError(404, 'Envelope not found');
        return { identityKey: publicKeys.get(e.senderUserId).identityKey };
      },
      pendingEnvelopes: async () => [...inbox],
      acknowledge: async (_token, id) => { const i = inbox.findIndex(e => e.id === id); if (i >= 0) inbox.splice(i, 1); },
    },
    './PhotoApi': photos,
  })('service/Messenger');
  relay.inboxes.set(userId, inbox);
  return { messenger: launch(), restart: launch, secure, local, faults, encryptions, inbox, sent, receivedPhotos, id: userId };
}
