// ProtocolInteropTest passes only its random loopback port in argv and one invitation on stdin.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { bootDevice } from './device.mjs';
import { registrationFields } from './test-invites.mjs';

const base = `http://127.0.0.1:${process.argv[2]}/api/v1`;
const text = 'fixture first', reply = 'fixture reply';
const history = async (device, peer) => (await device.call('getMessages', peer)).map(m => [m.text, m.isSent]);
const only = items => { assert.equal(items.length, 1); return items[0]; };
async function register(device, username, inviteCode) {
  const account = await device.call('register', username, inviteCode);
  assert.deepEqual(await device.call('refreshAccess'), {
    status: 1, canUseApp: true, canInvite: true, canClaimInvite: false, mode: 'ENFORCED',
  });
  return account;
}
let sender = bootDevice('sender', base, { dropResponse: true });
const recipient = bootDevice('recipient', base);
let replacement;
try {
  const alice = await register(sender, 'fixturealice', (await registrationFields()).inviteCode);
  const invitation = await sender.call('createInvitation');
  assert(!Object.hasOwn(invitation, 'revocationSecret') && invitation.expiresAt > Date.now());
  const bob = await register(recipient, 'fixturebob', invitation.inviteCode);
  const aid = alice.userId, bid = bob.userId;
  await sender.call('startChat', bob.username);
  await recipient.call('enableInboxProtection');
  await sender.call('requestDelivery', bid);
  const request = only(await recipient.call('getDeliveryRequests'));
  assert.equal(request.senderId, aid);
  await recipient.call('acceptDeliveryRequest', aid, request.requestId);
  assert.deepEqual(await recipient.call('getDeliveryRequests'), []);

  await assert.rejects(sender.call('sendText', bid, text), { status: 0 });
  const original = only((await sender.call('$trace')).posts);
  assert.equal(original.status, 201);
  assert(original.key && /^\d+$/.test(original.created));
  assert(Number.isSafeInteger(original.id) && original.id > 0);
  assert.equal(JSON.parse(original.body).type, 'INITIAL');
  const bubble = only(await sender.call('getMessages', bid));
  assert.equal(bubble.textOutcome, 'delivery uncertain');

  assert.equal(await recipient.call('pollMessages'), 1);
  assert.deepEqual(await history(recipient, aid), [[text, false]]);
  assert.deepEqual((await recipient.call('$trace')).acks, [[original.id, 204]]);

  await sender.close();
  sender = bootDevice('sender', base); // no account, outbox or ratchet objects survive
  assert.deepEqual(await sender.call('getAccount'), alice);
  const recovered = only(await sender.call('getMessages', bid));
  assert.equal(recovered.id, bubble.id);
  assert.equal(recovered.textOutcome, 'delivery uncertain');
  await sender.call('retryMessage', bid, recovered.id);
  const replay = only((await sender.call('$trace')).posts);
  assert.equal(replay.status, 201);
  assert(replay.body === original.body && replay.key === original.key && replay.created === original.created,
    'retry must reuse the serialized body, idempotency key and creation header');
  assert.equal(replay.id, original.id);
  const sent = only(await sender.call('getMessages', bid));
  assert.equal(sent.id, bubble.id);
  assert(!sent.pending && !sent.failed && !sent.textOutcome);

  const beforePoll = (await recipient.call('$trace')).inboxes;
  assert.deepEqual(beforePoll, [[original.id]]);
  assert.equal(await recipient.call('pollMessages'), 0);
  assert.deepEqual((await recipient.call('$trace')).inboxes.slice(beforePoll.length), [[]],
    'poll after retry must issue a fresh GET returning an empty inbox');
  assert.deepEqual(await history(recipient, aid), [[text, false]]);
  // Replaying stored ciphertext alone wouldn't prove the restarted ratchet still works.
  await recipient.call('sendText', aid, reply);
  assert.equal(JSON.parse(only((await recipient.call('$trace')).posts).body).type, 'RATCHET');
  assert.equal(await sender.call('pollMessages'), 1);
  assert.deepEqual(await history(sender, bid), [[text, true], [reply, false]]);

  replacement = bootDevice('replacement', base);
  const offer = await replacement.call('startReceivingTransfer');
  const target = await sender.call('parseTransferQr', offer.qr);
  assert(target && (await sender.call('describeTransferKey', target)).safetyCode === offer.safetyCode);
  assert.equal(await replacement.call('completeReceivingTransfer'), null);
  const approval = await sender.call('approveTransfer', target);
  assert.equal(await sender.call('transferState', approval), 'waiting');
  await sender.close();
  assert.deepEqual(await replacement.call('completeReceivingTransfer'), alice);
  sender = bootDevice('sender', base);
  assert.equal(await sender.call('transferState', await sender.call('pendingPhoneMove')), 'moved');
  await sender.call('forgetMovedAccount');
  assert.equal(await sender.call('getAccount'), null);
  await replacement.close();
  replacement = bootDevice('replacement', base);
  assert.deepEqual(await replacement.call('getAccount'), alice);
  assert.equal(only(await replacement.call('getContacts')).userId, bid);
  assert.deepEqual(await history(replacement, bid), [[text, true], [reply, false]]);
  assert.equal((await replacement.call('$trace')).posts.length, 0);
  writeFileSync('verdict', 'PASS', { flag: 'wx' });
} catch (error) {
  const line = error.stack?.match(/journey\.mjs:(\d+):/)?.[1];
  writeFileSync('verdict', `FAIL journey line ${line ?? 'unknown'}`, { flag: 'wx' });
  process.exitCode = 1;
} finally {
  await Promise.all([sender.close(), recipient.close(), replacement?.close()]);
}
