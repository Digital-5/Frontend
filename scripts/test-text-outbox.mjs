// Run offline: node --test scripts/test-text-outbox.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { device, ops } from './ratchet-fixture.mjs';

test('lost text response after enqueue, recipient ACK, later send and cold sender restart', async () => {
  const keys = new Map(), relay = { inboxes: new Map(), sequence: 0, attempts: [], accepted: new Map(), pushes: [], drop: true };
  const photos = { enablePhotos: async () => {} };
  const alice = device('alice', keys, relay, photos), bob = device('bob', keys, relay, photos);
  await alice.messenger.register('alice'); await bob.messenger.register('bobby');
  await assert.rejects(alice.messenger.sendText('bob', 'first'), /lost response/);
  const [original] = await alice.messenger.getMessages('bob');
  await bob.messenger.pollMessages(); // ACK deletes the envelope, not the relay's retry result
  assert.equal(bob.inbox.length, 0);
  await alice.messenger.sendText('bob', 'second');
  const before = alice.secure.get('session_bob');
  alice.messenger = alice.restart();
  await Promise.all([alice.messenger.pollMessages(), alice.messenger.retryMessage('bob', original.id)]);
  assert.deepEqual(relay.attempts, [relay.attempts[0], relay.attempts[1], relay.attempts[0]]);
  const [body, retry] = JSON.parse(relay.attempts[0]);
  assert.equal(body.type, 'INITIAL');
  assert.match(retry.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(alice.secure.get('session_bob'), before);
  assert.deepEqual(alice.encryptions, ['initiate', 'encrypt']);
  assert.equal(alice.sent.length, 2);
  assert.deepEqual(relay.pushes, alice.sent.map(e => e.id)); // no new push on replay after ACK
  await bob.messenger.pollMessages();
  assert.deepEqual((await bob.messenger.getMessages('alice')).map(m => m.text), ['first', 'second']);
  assert.deepEqual((await alice.messenger.getMessages('bob')).map(m => [m.text, !!m.pending, !!m.failed]),
    [['first', false, false], ['second', false, false]]);
  await bob.messenger.sendText('alice', 'reply'); await alice.messenger.pollMessages();
  await alice.messenger.sendText('bob', 'after restart'); await bob.messenger.pollMessages();
  assert.equal(alice.sent.at(-1).type, 'RATCHET');
  assert.equal((await bob.messenger.getMessages('alice')).at(-1).text, 'after restart');
});
async function textFixture() {
  const keys = new Map(), relay = { inboxes: new Map(), sequence: 0, attempts: [], accepted: new Map() };
  const photos = { enablePhotos: async () => {} };
  const alice = device('alice', keys, relay, photos), bob = device('bob', keys, relay, photos);
  await alice.messenger.register('alice'); await bob.messenger.register('bobby');
  return { alice, bob, relay, keys, photos };
}

test('comparison and profile show the same full safety numbers without sending a message', async () => {
  const { alice, bob, relay } = await textFixture();
  await alice.messenger.sendText('bob', 'establish'); await bob.messenger.pollMessages();
  const before = relay.attempts.length;
  const review = await alice.messenger.compareIdentity('bob');
  const reverse = await bob.messenger.compareIdentity('alice');
  assert.match(review.fingerprint, /^[a-f0-9]{5}( [a-f0-9]{5}){11}$/i);
  assert.notEqual(review.fingerprint, review.ownFingerprint);
  assert.equal(review.fingerprint, await bob.messenger.getOwnSafetyNumber());
  assert.equal(reverse.fingerprint, await alice.messenger.getOwnSafetyNumber());
  assert.equal(review.ownFingerprint, reverse.fingerprint);
  assert.equal(reverse.ownFingerprint, review.fingerprint);
  assert.deepEqual(review.heldIds, []);
  await alice.messenger.confirmIdentity(review);
  assert.equal(relay.attempts.length, before);
});

for (const cut of ['legacy', 'downgraded', 'unknown', 'changed sender', 'changed relay', 'expired', 'deadline during probe', '410', '409']) {
  test(`uncertain text stops safely: ${cut}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
    const { alice, relay } = await textFixture();
    relay.drop = true;
    relay.probe = () => cut !== 'legacy';
    await assert.rejects(alice.messenger.sendText('bob', 'possibly accepted'), /lost response/);
    const [row] = await alice.messenger.getMessages('bob');
    if (cut === 'changed sender') alice.secure.set('identity', (await ops.register({ oneTimeCount: 0 })).identity);
    if (cut === 'changed relay') relay.base = 'other';
    if (cut === 'expired') t.mock.timers.tick(86400000);
    relay.probe = () => {
      if (cut === 'unknown') throw Error('not authenticated');
      if (cut === 'deadline during probe') t.mock.timers.tick(86400000);
      return cut !== 'downgraded'; // upgrading cannot make the first legacy POST idempotent
    };
    if (cut === '409' || cut === '410') relay.reject = [Number(cut), 'stopped', {
      code: cut === '409' ? 'IDEMPOTENCY_CONFLICT' : 'RETRY_WINDOW_EXPIRED',
    }];
    alice.messenger = alice.restart();
    await alice.messenger.pollMessages(); await alice.messenger.retryMessage('bob', row.id).catch(() => {});
    alice.messenger = alice.restart(); await alice.messenger.pollMessages();
    assert.equal(relay.attempts.length, relay.reject ? 2 : 1);
    assert.deepEqual(alice.encryptions, ['initiate']);
    const [final] = await alice.messenger.getMessages('bob');
    assert.equal(final.textOutcome, 'delivery uncertain');
  });
}

test('crash during legacy POST completion does not enable replay on a later capable relay', async () => {
  const { alice, relay } = await textFixture();
  relay.probe = () => false;
  alice.faults.beforeWrite = (key, entries) => {
    if (key.startsWith('text_outbox') && entries[0]?.state.phase === 'finished') throw Error('disk full');
  };
  await assert.rejects(alice.messenger.sendText('bob', 'legacy'), /disk full/);
  const session = alice.secure.get('session_bob');
  delete alice.faults.beforeWrite; relay.probe = () => true;
  alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  assert.equal(relay.attempts.length, 1); assert.equal(JSON.parse(relay.attempts[0])[1], null);
  assert.equal((await alice.messenger.getMessages('bob'))[0].textOutcome, 'delivery uncertain');
  assert.equal(alice.secure.get('session_bob'), session);
});

test('commit barrier repairs a torn ratchet before an interleaved send, then replays only bytes', async () => {
  const { alice, bob, relay } = await textFixture();
  await alice.messenger.sendText('bob', 'initial');
  const before = alice.secure.get('session_bob');
  alice.faults.beforeSave = (key, next) => {
    if (key !== 'session_bob') return;
    alice.secure.set(key, next.slice(0, 1800) + before.slice(1800));
    throw Error('native save interrupted');
  };
  await assert.rejects(alice.messenger.sendText('bob', 'torn'), /save interrupted/);
  assert.equal(relay.attempts.length, 1);
  delete alice.faults.beforeSave; alice.messenger = alice.restart();
  await alice.messenger.sendText('bob', 'later'); const latest = alice.secure.get('session_bob');
  await alice.messenger.pollMessages(); await bob.messenger.pollMessages();
  assert.deepEqual(alice.encryptions, ['initiate', 'encrypt', 'encrypt']);
  assert.equal(alice.secure.get('session_bob'), latest);
  assert.deepEqual((await bob.messenger.getMessages('alice')).map(m => m.text).sort(), ['initial', 'later', 'torn']);
});

test('a stale commit cannot overwrite a replacement or even a newer same-key session on restart', async () => {
  const { alice, bob, relay } = await textFixture();
  await alice.messenger.sendText('bob', 'initial');
  const before = alice.secure.get('session_bob');
  alice.faults.beforeSave = () => { throw Error('disk full'); };
  await assert.rejects(alice.messenger.sendText('bob', 'obsolete'), /disk full/);
  delete alice.faults.beforeSave;
  // A session installed outside this process (e.g. another client version). A
  // plausible-looking prior contact pin is not permission to restore the WAL.
  const newer = await ops.encrypt({ session: (await ops.encrypt({ session: before, text: 'other' })).session, text: 'newer' });
  alice.secure.set('session_bob', newer.session);
  alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  assert.equal(alice.secure.get('session_bob') === newer.session, true, 'rewound the ratchet');
  assert.equal(relay.attempts.length, 1);
  assert.equal((await alice.messenger.getMessages(bob.id)).at(-1).textOutcome, 'not sent');
});

test('journal allocation failure leaves no POST or session, and the bubble is not stuck sending', async () => {
  const { alice, relay } = await textFixture();
  await alice.messenger.getMessages('bob');
  alice.faults.beforeWrite = key => { if (key.startsWith('text_outbox')) throw Error('vault full'); };
  await assert.rejects(alice.messenger.sendText('bob', 'not staged'), /vault full/);
  assert.equal(alice.secure.has('session_bob'), false); assert.equal(relay.attempts.length, 0);
  const [m] = await alice.messenger.getMessages('bob');
  assert.equal(m.textOutcome, 'not sent'); assert.equal(m.pending, undefined);
});

test('relay rejection of pinned replay after recipient rotation never re-encrypts to the new key', async () => {
  const { alice, bob, keys, relay, photos } = await textFixture(); relay.drop = true;
  await assert.rejects(alice.messenger.sendText('bob', 'old phone only'), /lost response/);
  await bob.messenger.pollMessages();
  const replacement = device('bob', keys, relay, photos); await replacement.messenger.register('bobby');
  alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  const m = (await alice.messenger.getMessages('bob'))[0];
  await alice.messenger.retryMessage('bob', m.id); await alice.messenger.pollMessages();
  assert.equal(m.textOutcome, 'delivery uncertain');
  assert.deepEqual(relay.attempts, [relay.attempts[0], relay.attempts[0]]);
  const review = await alice.messenger.compareIdentity('bob');
  assert.deepEqual(review.heldIds, []); await alice.messenger.confirmIdentity(review);
  await alice.messenger.retryMessage('bob', m.id); await alice.messenger.pollMessages();
  assert.deepEqual(alice.encryptions, ['initiate']);
  await replacement.messenger.pollMessages(); assert.deepEqual(await replacement.messenger.getMessages('alice'), []);
});

test('RATCHET response loss interleaved with an incoming reply does not rewind the receive chain', async () => {
  const { alice, bob, relay } = await textFixture();
  await alice.messenger.sendText('bob', 'initial'); await bob.messenger.pollMessages();
  await bob.messenger.sendText('alice', 'open'); await alice.messenger.pollMessages();
  relay.drop = true;
  await assert.rejects(alice.messenger.sendText('bob', 'ratcheted'), /lost response/);
  const lost = relay.attempts.at(-1); assert.equal(JSON.parse(lost)[0].type, 'RATCHET');
  await bob.messenger.pollMessages(); await bob.messenger.sendText('alice', 'arrived');
  relay.probe = () => { throw Error('capability unavailable'); }; await alice.messenger.pollMessages();
  assert.equal((await alice.messenger.getMessages('bob')).at(-1).text, 'arrived');
  const state = alice.secure.get('session_bob');
  delete relay.probe; alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  assert.equal(relay.attempts.at(-1), lost); assert.equal(alice.secure.get('session_bob') === state, true);
  assert.deepEqual(alice.encryptions, ['initiate', 'encrypt']);
  await alice.messenger.sendText('bob', 'next'); await bob.messenger.pollMessages();
  assert.deepEqual((await bob.messenger.getMessages('alice')).map(m => m.text), ['initial', 'open', 'ratcheted', 'arrived', 'next']);
});

test('revoke while an accepted text awaits replay: no recreation after regrant or recipient ACK', async () => {
  const { alice, bob, relay } = await textFixture(); relay.drop = true;
  await assert.rejects(alice.messenger.sendText('bob', 'already accepted'), /lost response/);
  await bob.messenger.pollMessages();
  relay.reject = [403, 'Forbidden']; alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  const [row] = await alice.messenger.getMessages('bob');
  assert.equal(row.textOutcome, 'delivery uncertain'); assert.ok(!row.held);
  delete relay.reject; await alice.messenger.retryMessage('bob', row.id); await alice.messenger.pollMessages();
  assert.equal(relay.attempts.length, 2); assert.ok(relay.attempts[0] === relay.attempts[1]);
  assert.deepEqual(alice.encryptions, ['initiate']); assert.equal(bob.inbox.length, 0);
  assert.deepEqual((await bob.messenger.getMessages('alice')).map(m => m.text), ['already accepted']);
});

test('a denied INITIAL leaves the pending handshake intact for the next admitted text', async () => {
  const { alice, bob, relay } = await textFixture(); relay.reject = [403, 'Forbidden'];
  await assert.rejects(alice.messenger.sendText('bob', 'denied'), /allow delivery/);
  alice.messenger = alice.restart(); delete relay.reject; await alice.messenger.pollMessages();
  assert.equal(relay.attempts.length, 1);
  await alice.messenger.sendText('bob', 'allowed'); await bob.messenger.pollMessages();
  assert.deepEqual(alice.sent.map(m => m.type), ['INITIAL']);
  assert.deepEqual(alice.encryptions, ['initiate', 'encrypt']);
  assert.deepEqual((await bob.messenger.getMessages('alice')).map(m => m.text), ['allowed']);
});

test('after a denied manual retry loses its response, regrant alone cannot resume POSTs', async () => {
  const { alice, bob, relay } = await textFixture(); relay.reject = [403, 'Forbidden'];
  await assert.rejects(alice.messenger.sendText('bob', 'manual only'), /allow delivery/);
  const [row] = await alice.messenger.getMessages('bob');
  delete relay.reject; relay.drop = true;
  await assert.rejects(alice.messenger.retryMessage('bob', row.id), /lost response/);
  await bob.messenger.pollMessages(); alice.messenger = alice.restart(); await alice.messenger.pollMessages();
  assert.equal(relay.attempts.length, 2);
  const [uncertain] = await alice.messenger.getMessages('bob');
  assert.equal(uncertain.textOutcome, 'delivery uncertain'); assert.ok(uncertain.retryExact);
  await alice.messenger.retryMessage('bob', row.id);
  assert.equal(relay.attempts.length, 3); assert.ok(relay.attempts.every(a => a === relay.attempts[0]));
  assert.deepEqual(alice.encryptions, ['initiate']); assert.equal(bob.inbox.length, 0);
});