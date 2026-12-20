// Called by the staged ProtocolInteropTest. Importing this module starts no server/client.
import process from 'node:process';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { bootDevice } from './device.mjs';

const first = 'fixture first', reply = 'fixture reply', next = 'fixture next';
const history = async (phone, peer) => (await phone.call('getMessages', peer)).map(m => [m.text, m.isSent]);
const single = items => { assert.equal(items.length, 1); return items[0]; };
const sent = async (a, bid) => {
  const m = single(await a.call('getMessages', bid));
  assert.equal(m.text, first); assert.equal(m.isSent, true);
  assert(!m.pending && !m.failed && !m.textOutcome);
  return m.id;
};

export async function journey(port, phase = () => {}) {
  assert.match(String(port), /^[1-9]\d{0,4}$/); assert(+port <= 65535);
  const boot = side => bootDevice(side, `http://127.0.0.1:${port}/api/v1`);
  let a, b;
  try {
    phase('register'); a = await boot('sender'); b = await boot('recipient');
    const alice = await a.call('register', 'fixturealice'), bob = await b.call('register', 'fixturebob');
    const aid = alice.userId, bid = bob.userId; assert(aid && bid && aid !== bid);
    assert.equal((await a.call('startChat', bob.username)).userId, bid);
    assert.equal((await b.call('startChat', alice.username)).userId, aid);

    phase('grant'); assert.equal(await b.call('getInboxProtection'), false);
    await b.call('enableInboxProtection'); assert.equal(await b.call('getInboxProtection'), true);
    assert.equal(await b.call('getDeliveryGrant', aid), false);
    await b.call('setDeliveryGrant', aid, true); assert.equal(await b.call('getDeliveryGrant', aid), true);

    phase('response-loss'); await a.call('$dropNextPostResponse');
    await assert.rejects(a.call('sendText', bid, first), { status: 0 });
    const original = single((await a.call('$trace')).posts);
    assert.equal(original.status, 201); assert.equal(original.type, 'INITIAL'); assert.equal(original.dropped, true);
    assert(original.keyed && Number.isSafeInteger(original.id) && original.id > 0);
    const bubble = single(await a.call('getMessages', bid));
    assert.equal(bubble.text, first); assert.equal(bubble.isSent, true); assert.equal(bubble.textOutcome, 'delivery uncertain');

    phase('decrypt-ack'); assert.equal(await b.call('pollMessages'), 1);
    assert.deepEqual(await history(b, aid), [[first, false]]);
    assert.equal(await b.call('pollMessages'), 0);
    let trace = await b.call('$trace');
    assert.deepEqual(trace.inboxes, [[original.id], []]); assert.deepEqual(trace.acks, [[original.id, 204]]);

    phase('cold-retry'); await a.close(); a = await boot('sender');
    assert.deepEqual(await a.call('getAccount'), alice);
    const recovered = single(await a.call('getMessages', bid));
    assert.equal(recovered.id, bubble.id); assert.equal(recovered.textOutcome, 'delivery uncertain');
    await a.call('retryMessage', bid, recovered.id);
    const replay = single((await a.call('$trace')).posts);
    assert([200, 201].includes(replay.status)); assert.equal(replay.id, original.id);
    assert(replay.keyed && replay.signature === original.signature); // exact body, key and creation header
    assert.equal(await sent(a, bid), bubble.id);
    assert.equal(await b.call('pollMessages'), 0); trace = await b.call('$trace');
    assert.deepEqual(trace.inboxes, [[original.id], [], []]); assert.deepEqual(trace.acks, [[original.id, 204]]);
    assert.deepEqual(await history(b, aid), [[first, false]]);

    phase('continued-decryption'); await b.call('sendText', aid, reply);
    assert.equal(single((await b.call('$trace')).posts).type, 'RATCHET');
    assert.equal(await a.call('pollMessages'), 1);
    assert.deepEqual(await history(a, bid), [[first, true], [reply, false]]);
    await a.call('sendText', bid, next);
    const posts = (await a.call('$trace')).posts; assert.equal(posts.length, 2);
    const queued = posts[1]; assert.equal(queued.status, 201); assert.equal(queued.type, 'RATCHET');
    assert(queued.id !== original.id);

    phase('revoke'); await b.call('setDeliveryGrant', aid, false);
    assert.equal(await b.call('getDeliveryGrant', aid), false);
    await assert.rejects(a.call('sendText', bid, 'fixture not admitted'));
    const after = (await a.call('$trace')).posts;
    assert.equal(after.length, 3); assert.equal(after[2].status, 403);

    phase('drain'); assert.equal(await b.call('pollMessages'), 1);
    assert.equal(await b.call('pollMessages'), 0); trace = await b.call('$trace');
    assert.deepEqual(trace.inboxes.slice(3), [[queued.id], []]);
    assert.deepEqual(trace.acks, [[original.id, 204], [queued.id, 204]]);
    assert.deepEqual(await history(b, aid), [[first, false], [reply, true], [next, false]]);
    return { first_post: original.status, first_ack: trace.acks[0][1], replay: replay.status,
      same_envelope_id: replay.id === original.id, same_request: replay.signature === original.signature,
      recipient_page_sizes: trace.inboxes.map(page => page.length),
      recipient_bubbles_after_retry: 1, continued_post_type: queued.type, denied_post: after[2].status,
      drain_ack: trace.acks[1][1] };
  } finally { await Promise.all([a?.close(), b?.close()]); }
}

export async function main() {
  let phase = 'setup', result;
  try {
    const observations = await journey(process.argv[2], p => { phase = p; });
    writeFileSync(process.env.APP_VERDICT + '.json', JSON.stringify(observations), {flag: 'wx', mode: 0o600});
    result = 'PASS app-e2e';
  } catch (e) {
    // Emit diagnostics, never exception messages/operands, URLs, account IDs or wire data.
    const line = e.stack?.match(/\/journey\.mjs:(\d+):\d+/)?.[1];
    result = `FAIL ${phase}${line ? ` line=${line}` : ''}${Number.isInteger(e.status) ? ` HTTP=${e.status}` : ''}`;
    process.exitCode = 1;
  }
  writeFileSync(process.env.APP_VERDICT, result, { flag: 'wx', mode: 0o600 });
}
