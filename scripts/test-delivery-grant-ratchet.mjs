// node --test scripts/test-delivery-grant-ratchet.mjs
// Two production clients and real crypto, with in-memory device stores and relay I/O.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const jpeg = readFileSync(join(root, 'assets/profile.jpeg'), 'base64');
const signal = createRequire(import.meta.url)('../../SignalProtocolReactLib/dist/index.js');
// A separate module cache per launch models the loss of all volatile state.
function modules(adapters = {}) {
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {}; cache.set(file, exports);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const require = createRequire(file);
    compileFunction(outputText, ['require', 'exports'], { filename: file })(id => {
      if (Object.hasOwn(adapters, id)) return adapters[id];
      if (id === 'signal-protocol-react-lib') return signal;
      return id.startsWith('.') ? load(join(dirname(file), id + '.ts')) : require(id);
    }, exports);
    return exports;
  }
  return path => load(join(root, 'src', path + '.ts'));
}
const { ops } = modules()('crypto/core');
const { ApiError, hasCode, IDENTITY_CHANGED, TRANSFER_IN_PROGRESS } = modules({ './config': {} })('service/api');

test('revocation between upload and INITIAL: restart, regrant and explicit retry deliver once; later ratchet texts decrypt', async () => {
  const sender = '00000000-0000-4000-8000-00000000000a', recipient = '00000000-0000-4000-8000-00000000000b';
  const grants = new Set(), keys = new Map(), blobs = new Map(), envelopes = [], accepted = [], receipts = [];
  let revokeAfterUpload;
  let posts = 0, chainSteps = 0, firstEnvelope;
  function device(self) {
    const files = new Map(), secure = new Map();
    const launch = () => modules({
      './config': { DEVICE_ID: 1, getApiUrl: () => 'fixture' }, '../crypto/engine': { call: (op, args) => {
        if (op === 'initiate' || op === 'encrypt') chainSteps++;
        return ops[op](args);
      } },
      './LocalStore': { read: async (k, fallback) => files.get(k) ?? fallback, peek: k => files.get(k),
        write: async (k, v) => { files.set(k, globalThis.structuredClone(v)); } },
      './StoreKeys': { getValue: async k => secure.get(k) ?? null, saveValue: async (k, v) => { secure.set(k, v); },
        deleteValue: async k => { secure.delete(k); } },
      './api': {
        ApiError, hasCode, IDENTITY_CHANGED, TRANSFER_IN_PROGRESS, textReplaySupported: async () => false, RETRY_WINDOW_SECONDS: 86400, register: async (_name, upload) => { keys.set(self, upload); return self; },
        fetchBundle: async (_token, peer) => {
          const k = keys.get(peer);
          return { identityKey: k.identityKey, signedPreKey: k.signedPreKey, oneTimePreKey: k.oneTimePreKeys.shift(),
            kemPreKey: { ...k.oneTimeKemPreKeys.shift(), lastResort: false } };
        },
        setDeliveryGrant: async (_token, peer, allow) => { const id = `${self}:${peer}`; if (allow) grants.add(id); else grants.delete(id); },
        sendEnvelope: async (_token, e) => {
          posts++;
          assert.equal(e.recipientIdentityKey, keys.get(e.recipientUserId).identityKey);
          if (posts === 1) firstEnvelope = globalThis.structuredClone(e);
          if (posts === 2) assert.ok(JSON.stringify(e) === JSON.stringify(firstEnvelope), 'Retry changed the envelope');
          if (!grants.has(`${e.recipientUserId}:${self}`)) throw new ApiError(403, 'Forbidden');
          const env = { ...e, id: accepted.length + 1, senderUserId: self, senderDeviceId: 1 };
          accepted.push(env); envelopes.push(env); return env;
        },
        pendingEnvelopes: async () => envelopes.filter(e => e.recipientUserId === self),
        acknowledge: async (_token, id) => { const i = envelopes.findIndex(e => e.id === id); if (i >= 0) envelopes.splice(i, 1); },
      },
      './PhotoApi': {
        enablePhotos: async () => {}, uploadPhoto: async (_token, peer, id, bytes, _receiptHash, pin) => {
          assert.equal(pin, keys.get(peer).identityKey);
          assert.ok(grants.has(`${peer}:${self}`));
          const status = { state: 'QUEUED', expiresAt: Date.now() + 86400_000, receipt: null };
          blobs.set(id, { bytes, status });
          if (revokeAfterUpload) { const revoke = revokeAfterUpload; revokeAfterUpload = null; await revoke(); }
          return status;
        },
        photoStatus: async (_token, id) => blobs.get(id).status,
        downloadPhoto: async (_token, id) => blobs.get(id).bytes,
        ackPhoto: async (_token, id, receipt) => { receipts.push(id); Object.assign(blobs.get(id).status, { state: 'DELIVERED', receipt }); },
      },
    })('service/Messenger');
    return launch;
  }
  const launchAlice = device(sender), launchBob = device(recipient);
  let alice = launchAlice(); const bob = launchBob();
  await Promise.all([alice.register('alice'), bob.register('bobby')]);
  await bob.setDeliveryGrant(sender, true);
  revokeAfterUpload = () => bob.setDeliveryGrant(sender, false);
  await assert.rejects(alice.sendPhoto(recipient, jpeg), /allow delivery/i);
  const [original] = await alice.getMessages(recipient);
  assert.equal(original.photo.state, 'permissionRequired');
  alice = launchAlice(); await alice.pollMessages(); await bob.pollMessages();
  assert.equal(posts, 1); assert.equal(accepted.length, 0); assert.equal(receipts.length, 0);
  assert.deepEqual(await bob.getMessages(sender), []);
  await bob.setDeliveryGrant(sender, true); await alice.pollMessages(); assert.equal(posts, 1);
  // Even stale Retry callbacks queued before the view refresh must coalesce.
  await Promise.all([alice.retryPhoto(recipient, original.id), alice.retryPhoto(recipient, original.id)]);
  assert.equal(chainSteps, 1); assert.equal(posts, 2); assert.equal(blobs.size, 1); assert.deepEqual(accepted.map(e => e.type), ['INITIAL']);
  const [retried] = await alice.getMessages(recipient); assert.equal(retried.id, original.id);
  assert.equal(retried.photo.state, 'queued'); assert.equal(retried.photo.transfer, original.photo.transfer);
  await bob.pollMessages();
  for (let i = 0; i < 100 && !receipts.length; i++) await setImmediate();
  assert.deepEqual(receipts, [original.photo.transfer]);
  assert.equal(await bob.getPhotoData(sender, original.id), jpeg);
  // Explicitly grant the reverse direction too. A reply establishes the ratchet.
  await alice.setDeliveryGrant(recipient, true); await bob.sendText(sender, 'reply');
  alice = launchAlice(); await alice.pollMessages(); await alice.sendText(recipient, 'after regrant');
  assert.equal(accepted.at(-1).type, 'RATCHET'); await bob.pollMessages();
  assert.deepEqual((await bob.getMessages(sender)).map(m => m.text), ['Photo', 'reply', 'after regrant']);
  const history = await alice.getMessages(recipient);
  assert.deepEqual(history.map(m => m.text), ['Photo', 'reply', 'after regrant']);
  assert.equal(history[0].id, original.id); assert.equal(history[0].photo.state, 'delivered');
  assert.equal(envelopes.length, 0);
});