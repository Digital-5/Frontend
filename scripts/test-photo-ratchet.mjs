// From Frontend (Node >=20.19, Frontend dependencies installed, sibling library built):
//   node --test scripts/test-photo-ratchet.mjs
// Client integration: two independent production Messengers, PhotoProtocol, and
// the actual Digital5 PQXDH/ratchet. Only relay I/O, on-device storage, the
// WebView call boundary and elapsed time are replaced. No services or files written.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { device, signal, jpeg, ops, openPhoto, testInvite } from './ratchet-fixture.mjs';

const ttl = 14 * 24 * 60 * 60 * 1000;

// Read public state, never wait for an arbitrary sleep: media fetch/save/receipt
// run outside the envelope queue so a slow attachment cannot block later text.
async function eventually(check, message) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await setImmediate();
  }
  assert.fail(message);
}

test('expired INITIAL photo is retried once in chat history; later ratchet texts still decrypt', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const publicKeys = new Map(), transfers = new Map(), receipts = [];
  const relay = { inboxes: new Map(), sequence: 0, attempts: [] };
  const photos = {
    enablePhotos: async () => {},
    uploadPhoto: async (_token, _peer, transfer, bytes, receiptHash) => {
      const status = { state: 'QUEUED', expiresAt: Date.now() + ttl, receipt: null };
      transfers.set(transfer, { bytes, receiptHash, status, downloads: 0 });
      return status;
    },
    photoStatus: async (_token, transfer) => transfers.get(transfer).status,
    downloadPhoto: async (_token, transfer) => {
      const entry = transfers.get(transfer);
      entry.downloads++;
      const { bytes } = entry;
      if (!bytes) throw Object.assign(new Error('Gone'), { status: 410 });
      return bytes.slice();
    },
    ackPhoto: async (_token, transfer, receipt) => {
      const { status } = transfers.get(transfer);
      Object.assign(status, { state: 'DELIVERED', receipt });
      receipts.push({ transfer, receipt });
      if (receipts.length === 1) throw new Error('Receipt committed; response lost');
    },
  };
  const alice = device('00000000-0000-4000-8000-00000000000a', publicKeys, relay, photos);
  const bob = device('00000000-0000-4000-8000-00000000000b', publicKeys, relay, photos);
  await Promise.all([
    alice.messenger.register('alice', testInvite(relay)),
    bob.messenger.register('bobby', testInvite(relay)),
  ]);
  const history = d => d.messenger.getMessages(d === alice ? bob.id : alice.id);
  const photoRow = async d => {
    const rows = (await history(d)).filter(m => m.photo);
    assert.equal(rows.length, 1, 'one logical photo in this device’s history');
    return rows[0];
  };
  const envelopeType = e => {
    const type = signal.messageType(signal.deserializeMessage(e.content));
    assert.equal(e.type, type);
    return type;
  };

  await alice.messenger.sendPhoto(bob.id, jpeg);
  const original = await photoRow(alice);
  assert.equal(envelopeType(alice.sent[0]), 'INITIAL');
  assert.deepEqual(JSON.parse(relay.attempts[0])[1], { photoTransferId: original.photo.transfer });
  const caption = 'This text was queued before the photo expired.';
  await alice.messenger.sendText(bob.id, caption); // Bob has not replied yet: may still carry prekeys
  t.mock.timers.tick(ttl + 1);
  const first = transfers.get(original.photo.transfer);
  assert.ok(first.status.expiresAt < Date.now());
  first.bytes = null; // relay fixture expires only the blob, not the queued INITIAL
  first.status.state = 'EXPIRED';
  await bob.messenger.pollMessages();
  await eventually(async () => (await photoRow(bob)).photo.state === 'expired', 'original photo did not expire on Bob');
  const placeholder = await photoRow(bob);
  assert.equal(placeholder.id, original.id);
  assert.equal(await bob.messenger.getPhotoData(alice.id, placeholder.id), null);
  assert.ok((await history(bob)).some(m => !m.isSent && m.text === caption));
  await alice.messenger.pollMessages();
  assert.equal((await photoRow(alice)).photo.state, 'expired');

  // Bob's real ratchet reply clears Alice's pending prekey before her retry.
  const reply = 'I received the caption, but not the picture.';
  await bob.messenger.sendText(alice.id, reply);
  await alice.messenger.pollMessages();
  assert.ok((await history(alice)).some(m => !m.isSent && m.text === reply));
  await alice.messenger.retryPhoto(bob.id, original.id);
  const retried = await photoRow(alice);
  assert.equal(retried.id, original.id);
  assert.equal(retried.timestamp, original.timestamp);
  assert.notEqual(retried.photo.transfer, original.photo.transfer);
  assert.equal(transfers.size, 2);
  const second = transfers.get(retried.photo.transfer);
  assert.notEqual(second.receiptHash, first.receiptHash);
  assert.ok(second.status.expiresAt > Date.now());
  const retryEnvelope = alice.sent.at(-1);
  assert.equal(envelopeType(retryEnvelope), 'RATCHET');
  assert.deepEqual(JSON.parse(relay.attempts.at(-1))[1], { photoTransferId: retried.photo.transfer });
  assert.notEqual(retryEnvelope.content, alice.sent[0].content);
  await bob.messenger.pollMessages();
  await eventually(() => receipts.length === 1, 'Bob did not submit the photo receipt');
  assert.ok((await bob.messenger.getPhotoData(alice.id, original.id)) === jpeg, 'decrypted JPEG differs');
  assert.equal(bob.receivedPhotos.length, 2);
  const [expired, fresh] = bob.receivedPhotos;
  assert.ok(expired.id === fresh.id && expired.transfer !== fresh.transfer);
  assert.ok(expired.key !== fresh.key && expired.proof !== fresh.proof, 'retry reused secrets');
  assert.throws(() => openPhoto(second.bytes, { ...fresh, key: expired.key }, alice.id, bob.id));

  // Same authenticated ciphertext under a NEW relay id, followed by new ciphertext.
  bob.inbox.push({ ...retryEnvelope, id: ++relay.sequence });
  t.mock.timers.tick(60_000); // allow Bob's pending receipt to be resubmitted
  const later = 'A new text after the retry and replay.';
  await alice.messenger.sendText(bob.id, later);
  assert.equal(envelopeType(alice.sent.at(-1)), 'RATCHET');
  await bob.messenger.pollMessages();
  await eventually(async () => (await photoRow(bob)).photo.state === 'delivered', 'lost receipt was not recovered');
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every(r => r.transfer === fresh.transfer && r.receipt === fresh.proof), 'incorrect receipt on retry');
  assert.equal(second.downloads, 1, 'retry the receipt, not the already-saved JPEG');
  assert.deepEqual((await history(bob)).filter(m => !m.isSent && !m.photo).map(m => m.text), [caption, later]);
  const delivered = await photoRow(bob);
  assert.equal(delivered.id, placeholder.id);
  assert.equal(delivered.timestamp, placeholder.timestamp);
  assert.equal(bob.inbox.length, 0);
  t.mock.timers.tick(60_000);
  await alice.messenger.pollMessages();
  assert.equal((await photoRow(alice)).photo.state, 'delivered');
});

test('an old photo cannot follow a peer to a replacement device; a fresh session carries later text', async () => {
  const publicKeys = new Map(), relay = { inboxes: new Map(), sequence: 0 };
  const photos = { enablePhotos: async () => {}, uploadPhoto: async () => { throw new Error('offline'); } };
  const alice = device('alice', publicKeys, relay, photos);
  const oldBob = device('bob', publicKeys, relay, photos);
  await alice.messenger.register('alice', testInvite(relay));
  await oldBob.messenger.register('bobby', testInvite(relay));
  await alice.messenger.sendText(oldBob.id, 'first phone'); await oldBob.messenger.pollMessages();
  await assert.rejects(alice.messenger.sendPhoto(oldBob.id, jpeg));
  const original = (await alice.messenger.getMessages(oldBob.id)).find(m => m.photo);
  const bob = device(oldBob.id, publicKeys, relay, photos);
  await bob.messenger.register('bobby', testInvite(relay));
  await bob.messenger.sendText(alice.id, 'from my replacement'); await alice.messenger.pollMessages();
  const rows = await alice.messenger.getMessages(bob.id);
  const safety = rows.filter(m => m.kind === 'identity-changed');
  assert.equal(safety.length, 1);
  assert.equal(safety[0].fingerprint, (await ops.bundlePeer(publicKeys.get(bob.id))).fingerprint);
  assert.equal(rows.find(m => m.id === original.id).photo.state, 'cancelled');
  await assert.rejects(alice.messenger.retryPhoto(bob.id, original.id));
  await alice.messenger.sendText(bob.id, 'new phone only');
  assert.equal(bob.inbox.length, 0, 'replacement received held text before comparison');
  const sentBeforeCompare = alice.sent.length;
  const a = await alice.messenger.compareIdentity(bob.id), b = await bob.messenger.compareIdentity(alice.id);
  assert.match(a.fingerprint, /^[a-f0-9]{5}( [a-f0-9]{5}){11}$/i);
  assert.match(a.safetyNumber, /^\d{5}( \d{5}){11}$/);
  assert.equal(a.safetyNumber, b.safetyNumber, 'both endpoints must derive the exact same symmetric safety number');
  assert.equal(a.qrPayload, b.qrPayload, 'both endpoints must derive the exact same symmetric QR payload');
  assert.ok(a.qrPayload.startsWith('D5:sn:1:'));
  assert.equal(await alice.messenger.verifySafetyNumberQr(bob.id, b.qrPayload, a), 'match');
  assert.equal(await bob.messenger.verifySafetyNumberQr(alice.id, a.qrPayload, b), 'match');
  assert.equal(await alice.messenger.verifySafetyNumberQr(bob.id, 'not-a-safety-qr', a), 'invalid');
  assert.equal(alice.sent.length, sentBeforeCompare, 'comparison alone must not release held text');
  assert.equal(bob.inbox.length, 0);
  await alice.messenger.confirmIdentity(a); await bob.messenger.pollMessages();
  assert.deepEqual((await bob.messenger.getMessages(alice.id)).filter(m => !m.isSent).map(m => m.text), ['new phone only']);
  assert.equal(bob.receivedPhotos.length, 0);
});
