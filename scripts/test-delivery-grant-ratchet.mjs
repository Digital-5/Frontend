// node --test scripts/test-delivery-grant-ratchet.mjs
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { device, jpeg, testInvite } from './ratchet-fixture.mjs';

test('revoked after upload: only an explicit retry delivers the original INITIAL photo', async () => {
  const sender = '00000000-0000-4000-8000-00000000000a', recipient = '00000000-0000-4000-8000-00000000000b';
  const keys = new Map(), relay = { inboxes: new Map(), sequence: 0, attempts: [] };
  const receipts = [];
  let upload;
  const photos = {
    enablePhotos: async () => {},
    uploadPhoto: async (_token, peer, id, bytes, _hash, pin) => {
      assert.equal(pin, keys.get(recipient).identityKey);
      assert.equal(peer, recipient);
      assert.ok(!upload, 'retry uploaded the blob twice');
      upload = { id, bytes, status: { state: 'QUEUED', expiresAt: Date.now() + 86400_000, receipt: null } };
      // The relay accepts the blob, but revokes delivery before the descriptor POST.
      relay.reject = [403, 'Forbidden'];
      return upload.status;
    },
    photoStatus: async (_token, id) => { assert.equal(id, upload.id); return upload.status; },
    downloadPhoto: async (_token, id) => { assert.equal(id, upload.id); return upload.bytes; },
    ackPhoto: async (_token, id, receipt) => {
      receipts.push(id);
      Object.assign(upload.status, { state: 'DELIVERED', receipt });
    },
  };
  const phone = device(sender, keys, relay, photos), other = device(recipient, keys, relay, photos);
  let alice = phone.messenger;
  const bob = other.messenger;
  await Promise.all([alice.register('alice', testInvite(relay)), bob.register('bobby', testInvite(relay))]);
  await assert.rejects(alice.sendPhoto(recipient, jpeg), /allow delivery/i);
  const [original] = await alice.getMessages(recipient);
  assert.equal(original.photo.state, 'permissionRequired');
  alice = phone.restart();
  await alice.pollMessages(); await bob.pollMessages();
  assert.equal(relay.attempts.length, 1);
  assert.deepEqual(JSON.parse(relay.attempts[0])[1], { photoTransferId: upload.id });
  assert.deepEqual(await bob.getMessages(sender), []);
  assert.deepEqual(receipts, []);

  await assert.rejects(alice.retryPhoto(recipient, original.id), /allow delivery/i);
  assert.equal(relay.attempts.length, 2);
  delete relay.reject; // regrant alone must not resume the paused job
  await alice.pollMessages();
  assert.equal(relay.attempts.length, 2);
  await Promise.all([alice.retryPhoto(recipient, original.id), alice.retryPhoto(recipient, original.id)]);
  assert.equal(relay.attempts.length, 3);
  assert.ok(relay.attempts.every(request => request === relay.attempts[0]), 'retry changed the envelope');
  assert.deepEqual(phone.encryptions, ['initiate']);
  assert.deepEqual(phone.sent.map(e => e.type), ['INITIAL']);
  const [retried] = await alice.getMessages(recipient);
  assert.equal(retried.id, original.id);
  assert.equal(retried.photo.state, 'queued');
  assert.equal(retried.photo.transfer, original.photo.transfer);
  await bob.pollMessages();
  for (let i = 0; i < 100 && !receipts.length; i++) await setImmediate();
  assert.deepEqual(receipts, [original.photo.transfer]);
  assert.ok((await bob.getPhotoData(sender, original.id)) === jpeg, 'decrypted JPEG differs');

  await bob.sendText(sender, 'reply');
  alice = phone.restart(); await alice.pollMessages(); await alice.sendText(recipient, 'after regrant');
  assert.equal(phone.sent.at(-1).type, 'RATCHET'); await bob.pollMessages();
  for (const history of [await bob.getMessages(sender), await alice.getMessages(recipient)]) {
    assert.deepEqual(history.map(m => m.text), ['Photo', 'reply', 'after regrant']);
    assert.equal(history[0].id, original.id);
    assert.equal(history[0].photo.state, 'delivered');
  }
  assert.equal(phone.inbox.length + other.inbox.length, 0);
});
