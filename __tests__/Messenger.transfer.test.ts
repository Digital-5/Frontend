import { createHash, webcrypto } from 'node:crypto';
import * as api from '../src/service/api';
import { openHistory, sealHistory, safetyCode, type TransferTarget } from '../src/service/TransferProtocol';
import * as Local from '../src/service/LocalStore';
import * as Messenger from '../src/service/Messenger';
import { editJobs } from '../src/service/PhotoJobs';
import * as Store from '../src/service/StoreKeys';
import { call } from '../src/crypto/engine';

jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: jest.fn() }));
jest.mock('../src/service/PhotoProtocol', () => ({ newPhotoId: () => require('node:crypto').randomUUID(), decodePhoto: () => null,
  escapePhotoText: (text: string) => text, unescapePhotoText: (text: string) => text }));
jest.mock('../src/crypto/engine', () => ({ call: jest.fn() }));
jest.mock('../src/service/LocalStore', () => {
  const values = new Map<string, unknown>();
  return {
    values,
    read: jest.fn(async (name: string, fallback: unknown) => (values.has(name) ? values.get(name) : fallback)),
    peek: jest.fn((name: string) => values.get(name)),
    write: jest.fn(async (name: string, value: unknown) => { values.set(name, value); }),
    wipe: jest.fn(async () => { values.clear(); }),
  };
});
jest.mock('../src/service/api', () => {
  const actual = jest.requireActual('../src/service/api');
  return {
    ApiError: actual.ApiError,
    hasCode: actual.hasCode,
    IDENTITY_CHANGED: actual.IDENTITY_CHANGED,
    TRANSFER_IN_PROGRESS: actual.TRANSFER_IN_PROGRESS,
    pendingEnvelopes: jest.fn(),
    acknowledge: jest.fn(),
    sendEnvelope: jest.fn(),
    transferChallenge: jest.fn(),
    approveTransfer: jest.fn(),
    cancelTransfer: jest.fn(),
    completeTransfer: jest.fn(),
    transferReceipt: jest.fn(),
    transferHistory: jest.fn(),
    accountStatus: jest.fn(),
    keyCount: jest.fn(),
    uploadOneTimes: jest.fn(),
    register: jest.fn(),
  };
});
jest.mock('../src/service/StoreKeys', () => ({ getValue: jest.fn(), saveValue: jest.fn(), deleteValue: jest.fn() }));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'https://example.test/api/v1' }));

const localValues = (Local as unknown as { values: Map<string, unknown> }).values;
// A real EncodeEC identity key from the protocol library (33 bytes: base64 without padding).
const NEW_KEY = 'BdOhvewjq6Z6Vj09bIFkwvjy3a7PaQ4faWkSAMaJnTFy';
const target = { identityKey: NEW_KEY, secret: Buffer.alloc(32).toString('base64') };
beforeAll(() => Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto }));

function archive(receiver: TransferTarget, account: Messenger.Account) {
  const context = { ...account, transferId: 't1' };
  const data = new TextEncoder().encode(JSON.stringify({ version: 1, userId: account.userId, chats: [{
    userId: 'peer', name: 'Friend', updatedAt: 42, messages: [{ id: 'm1', text: 'Hello', timestamp: 42, isSent: false }],
  }] }));
  return { ...context, ...sealHistory(receiver, context, data) };
}
let store: Map<string, string>;

const upload = {
  identityKey: NEW_KEY,
  signedPreKey: { id: 1, publicKey: 'spk', signature: 'sig' },
  kemPreKey: { id: 1, publicKey: 'kem', signature: 'sig', lastResort: true },
  oneTimePreKeys: [],
  oneTimeKemPreKeys: [],
};

function useStore(entries: [string, string][]) {
  store = new Map(entries);
  jest.mocked(Store.getValue).mockImplementation(async (key) => store.get(key) ?? null);
  jest.mocked(Store.saveValue).mockImplementation(async (key, value) => { store.set(key, value); });
  jest.mocked(Store.deleteValue).mockImplementation(async (key) => { store.delete(key); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(call).mockImplementation((async (op: string, args: { payload?: string }) => {
    if (op === 'inspect') return null; // Malformed wire fixture, not a failed engine call.
    if (op === 'authToken') return 'auth';
    if (op === 'bundlePeer') return { fingerprint: '11111 22222 33333 44444 55555 66666', remoteIdentityKey: NEW_KEY };
    if (op === 'signTransfer') return `signed(${args.payload})`;
    if (op === 'register') {
      return {
        identity: 'new-identity',
        signedPreKey: { id: 1, value: 'spk-private' },
        lastResort: { id: 1, value: 'kem-private' },
        oneTimePreKeys: [{ id: 2, value: 'otk-private' }],
        oneTimeKemPreKeys: [{ id: 2, value: 'kemotk-private' }],
        upload,
      };
    }
    throw new Error(`unexpected op ${op}`);
  }) as typeof call);
});

test('only accepts paired move codes and never silently downgrades to an account-only move', () => {
  expect(Messenger.parseTransferQr(`d5-transfer:1:${NEW_KEY}`)).toBeNull();
  expect(Messenger.parseTransferQr(`d5-transfer:2:${NEW_KEY}:${target.secret}`)).toEqual(target);
  expect(Messenger.parseTransferQr(`d5-transfer:2:${NEW_KEY}:x`)).toBeNull();
  expect(Messenger.parseTransferQr(NEW_KEY)).toBeNull();
  expect(Messenger.parseTransferQr('d5-transfer:1:not-a-key')).toBeNull();
  expect(Messenger.parseTransferQr(`d5-transfer:1:${NEW_KEY}=`)).toBeNull();
  expect(Messenger.parseTransferQr(`d5-transfer:1:A${NEW_KEY.slice(1)}`)).toBeNull();
  expect(Messenger.parseTransferQr('https://example.com')).toBeNull();
});

describe('new phone', () => {
  beforeAll(() => localValues.clear());
  let receiver: TransferTarget;

  test('shows its new key with a short safety code and keeps the same keys when reopened', async () => {
    useStore([]);
    const offer = await Messenger.startReceivingTransfer();
    receiver = Messenger.parseTransferQr(offer.qr)!;
    expect(receiver.identityKey).toBe(NEW_KEY);
    expect(offer.safetyCode).toMatch(/^\d{5}( \d{5}){3}$/);
    expect(offer.safetyCode).toBe(safetyCode(receiver));
    expect(offer.safetyCode).not.toBe(safetyCode(target));
    expect(store.get('identity')).toBe('new-identity');
    expect(store.get('opk_2')).toBe('otk-private');

    expect(await Messenger.startReceivingTransfer()).toEqual(offer);
    // Reopening the screen resumes; new keys would invalidate a QR code that was already scanned.
    expect(jest.mocked(call).mock.calls.filter(([op]) => op === 'register')).toHaveLength(1);
  });

  test('does not complete before durable import, and recovers a lost completion response', async () => {
    const account = { userId: 'u1', username: 'alice' };
    const saved = archive(receiver, account);
    jest.mocked(api.transferHistory).mockRejectedValueOnce(new api.ApiError(404, 'No matching account transfer.'))
      .mockResolvedValueOnce({ ...saved, username: 'other' }).mockResolvedValue(saved);
    await expect(Messenger.completeReceivingTransfer()).resolves.toBeNull();
    await expect(Messenger.completeReceivingTransfer()).rejects.toThrow(/verify or save/);
    expect(api.completeTransfer).not.toHaveBeenCalled();
    jest.mocked(api.completeTransfer).mockRejectedValueOnce(new api.ApiError(0, 'offline'))
      .mockRejectedValueOnce(new api.ApiError(404, 'gone'));
    await expect(Messenger.completeReceivingTransfer()).rejects.toThrow('offline');
    expect(localValues.get('chat_peer')).toMatchObject([{ text: 'Hello' }]);
    expect(store.has('account')).toBe(false);
    await expect(Messenger.register('different', 'unused')).rejects.toThrow('pending phone move');
    await expect(Messenger.cancelReceivingTransfer()).rejects.toThrow('Finish restoring');
    jest.mocked(api.transferReceipt).mockResolvedValueOnce(saved.receipt);
    await expect(Messenger.completeReceivingTransfer()).resolves.toEqual(account);
    expect(api.completeTransfer).toHaveBeenLastCalledWith(upload, saved.transferId, saved.receipt);
    expect(await Messenger.getMessages('peer')).toMatchObject([{ text: 'Hello' }]);
    expect(JSON.parse(store.get('account')!)).toEqual({ userId: 'u1', username: 'alice' });
    await expect(Messenger.getAccount()).resolves.toEqual({ userId: 'u1', username: 'alice' });
    expect(localValues.get('pendingTransfer')).toBeNull();
  });

  test('refuses to start while this phone already has an account', async () => {
    await expect(Messenger.startReceivingTransfer()).rejects.toThrow('already has an account');
  });
});

describe('old phone', () => {
  // The account from the "new phone" tests is the one being moved again here.
  beforeEach(() => {
    jest.mocked(api.transferChallenge).mockResolvedValue({ transferId: 't1', nonce: 'n1', expiresAt: Date.now() + 600_000 });
    jest.mocked(api.pendingEnvelopes).mockResolvedValue([]);
    jest.mocked(api.approveTransfer).mockResolvedValue(undefined);
    jest.mocked(api.cancelTransfer).mockResolvedValue(undefined);
  });

  test('locks, drains the inbox and signs exactly the payload the server checks', async () => {
    const steps: string[] = [];
    const approval = await Messenger.approveTransfer(target, (step) => steps.push(step));
    expect(steps).toEqual(['locking', 'fetching', 'encrypting', 'approving']);
    const [auth, body] = jest.mocked(api.approveTransfer).mock.calls[0];
    const digest = createHash('sha256').update(Buffer.from(body.ciphertext, 'base64')).digest('hex');
    expect(auth).toBe('auth');
    expect(body.receiptHash).toBe(createHash('sha256').update(Buffer.from(approval.receipt, 'hex')).digest('hex'));
    expect(body.signature).toBe(`signed(D5-ACCOUNT-TRANSFER-v2\nu1\nt1\nn1\n${NEW_KEY}\n${body.receiptHash}\n${digest})`);
    expect(JSON.stringify(body)).not.toContain(target.secret);
    expect(JSON.stringify(body)).not.toContain(approval.receipt);
    const context = { ...body, userId: 'u1', username: 'alice' };
    expect(new TextDecoder().decode(openHistory(target, context).history)).toContain('Hello');
    expect(() => openHistory(target, { ...context, transferId: 't2' })).toThrow();
    expect(api.cancelTransfer).not.toHaveBeenCalled();
  });

  const stuck = { id: 9, senderUserId: 'x', senderDeviceId: 1, recipientUserId: 'u1', recipientDeviceId: 1,
    type: 'RATCHET' as const, content: 'unreadable fixture' };

  test('stops for review without ACK or approval; cancel needs no further action', async () => {
    jest.mocked(api.pendingEnvelopes).mockResolvedValue([stuck]);
    await expect(Messenger.approveTransfer(target)).rejects.toMatchObject({ ids: [9] });
    expect(api.cancelTransfer).toHaveBeenCalledWith('auth');
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(api.approveTransfer).not.toHaveBeenCalled();
  });

  test('an interrupted inspect cannot authorize discard, even for previously reviewed IDs', async () => {
    jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([stuck]);
    jest.mocked(call).mockRejectedValueOnce(new Error('Crypto engine stopped'));
    await expect(Messenger.approveTransfer(target, undefined, [stuck.id])).rejects.toThrow('retry');
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(api.approveTransfer).not.toHaveBeenCalled();
    expect(api.cancelTransfer).toHaveBeenCalled();
  });

  test('same count but different unreadable IDs require fresh consent', async () => {
    jest.mocked(api.pendingEnvelopes).mockResolvedValue([{ ...stuck, id: 10 }]);
    await expect(Messenger.approveTransfer(target, undefined, [9])).rejects.toMatchObject({ ids: [10] });
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(api.approveTransfer).not.toHaveBeenCalled();
  });

  test('discards the reviewed page only and stops for the next unreadable page', async () => {
    let page = [stuck];
    jest.mocked(api.pendingEnvelopes).mockImplementation(async () => [...page]);
    jest.mocked(api.acknowledge).mockImplementationOnce(async () => { page = [{ ...stuck, id: 11 }]; });
    await expect(Messenger.approveTransfer(target, undefined, [9])).rejects.toMatchObject({ ids: [11] });
    expect(jest.mocked(api.acknowledge).mock.calls).toEqual([['auth', 9]]);
    expect(api.approveTransfer).not.toHaveBeenCalled();
  });

  test('never ACKs an ID that JSON numbers cannot represent reliably, even on confirmation', async () => {
    const id = Number.MAX_SAFE_INTEGER + 1;
    jest.mocked(api.pendingEnvelopes).mockResolvedValue([{ ...stuck, id }]);
    await expect(Messenger.approveTransfer(target, undefined, [id])).rejects.toThrow('envelope ID');
    expect(api.acknowledge).not.toHaveBeenCalled();
    expect(api.approveTransfer).not.toHaveBeenCalled();
  });

  test('ACKs previously saved mail and discards a confirmed unreadable set before approval', async () => {
    localValues.set('processed', [8]); // Previously saved; server ACK was lost.
    let page = [{ ...stuck, id: 8 }, stuck];
    jest.mocked(api.pendingEnvelopes).mockImplementation(async () => [...page]);
    jest.mocked(api.acknowledge).mockImplementation(async (_token, id) => { page = page.filter(e => e.id !== id); });
    await expect(Messenger.approveTransfer(target)).rejects.toMatchObject({ ids: [9] });
    expect(jest.mocked(api.acknowledge).mock.calls).toEqual([['auth', 8]]);
    await Messenger.approveTransfer(target, undefined, [9]);
    expect(jest.mocked(api.acknowledge).mock.calls).toEqual([['auth', 8], ['auth', 9]]);
    expect(api.approveTransfer).toHaveBeenCalledTimes(1);
  });

  test('unlocks the account again if approving fails', async () => {
    jest.mocked(api.approveTransfer).mockRejectedValueOnce(new api.ApiError(400, 'Invalid transfer signature.'));
    await expect(Messenger.approveTransfer(target)).rejects.toThrow('Invalid transfer signature.');
    expect(api.cancelTransfer).toHaveBeenCalledWith('auth');
  });

  test('requires the exact receipt for cleanup, never a transient authorization failure', async () => {
    const approval = { transferId: 't1', receipt: 'proof', expiresAt: Date.now() + 60_000 };
    jest.mocked(api.transferReceipt).mockResolvedValue(null);
    await expect(Messenger.transferState(approval)).resolves.toBe('waiting');
    const expired = { ...approval, expiresAt: Date.now() - 1 };
    jest.mocked(api.accountStatus).mockRejectedValueOnce(new api.ApiError(401, 'offline')).mockResolvedValueOnce(0);
    await expect(Messenger.transferState(expired)).rejects.toThrow('offline');
    await expect(Messenger.transferState(expired)).resolves.toBe('expired');
    jest.mocked(api.transferReceipt).mockResolvedValueOnce('wrong').mockResolvedValueOnce('proof');
    await expect(Messenger.transferState(approval)).rejects.toThrow(/receipt/);
    await expect(Messenger.transferState(approval)).resolves.toBe('moved');
  });

  test('after the move, forgets the account, its keys, sessions and local data', async () => {
    localValues.set('contacts', [{ userId: 'bob', name: 'Bob', lastMessage: '', updatedAt: 0, unread: 0 }]);
    localValues.set('counters', { ec: 4, kem: 4 });
    store.set('session_bob', 's');
    store.set('sessionold_bob_0', 'old');
    store.set('crossed_bob', 'c');
    store.set('opk_3', 'k');
    store.set('kem_3', 'k');
    store.set('spk_1', 'k');
    store.set('invitation', 'local invitation');

    await Messenger.forgetMovedAccount();

    expect([...store.keys()]).toEqual([]);
    expect(Local.wipe).toHaveBeenCalled();
    await expect(Messenger.getAccount()).resolves.toBeNull();
    await expect(Messenger.pollMessages()).resolves.toBe(0);
  });
});

test("shows this phone's own safety number, computed from its identity key", async () => {
  useStore([['identity', 'my-identity']]);
  jest.mocked(call).mockImplementation((async (op: string, args: { identity?: string }) => {
    if (op === 'ownFingerprint') return `fp-of-${args.identity}`;
    throw new Error(`unexpected op ${op}`);
  }) as typeof call);
  await expect(Messenger.getOwnSafetyNumber()).resolves.toMatch(/^fp-of-/);
  expect(call).toHaveBeenCalledWith('ownFingerprint', { identity: expect.any(String) });
});

describe('two accounts on the same phone without restarting', () => {
  const peer = 'shared-peer';
  const key = `chat_${peer}`;
  const secondCode = 'b'.repeat(43);
  let account: Messenger.Account;
  beforeEach(async () => {
    useStore([]);
    jest.mocked(api.register).mockReset().mockResolvedValueOnce('account-a').mockResolvedValueOnce('account-b');
    account = await Messenger.register('first', 'a'.repeat(43));
  });

  afterEach(() => Messenger.forgetMovedAccount());

  test('failed chat storage withholds the receipt and cancellation clears staged files before signup', async () => {
    await Messenger.forgetMovedAccount();
    const offer = await Messenger.startReceivingTransfer();
    jest.mocked(api.transferHistory).mockResolvedValueOnce(archive(Messenger.parseTransferQr(offer.qr)!, account));
    const write = jest.mocked(Local.write).getMockImplementation()!;
    jest.mocked(Local.write).mockImplementation(async (name, value) => {
      if (name === 'contacts') throw new Error('disk full');
      return write(name, value);
    });
    try {
      await expect(Messenger.completeReceivingTransfer()).rejects.toThrow(/verify or save/);
    } finally {
      jest.mocked(Local.write).mockImplementation(write);
    }
    expect(api.completeTransfer).not.toHaveBeenCalled();
    expect(await Messenger.pendingPhoneMove()).toBe('receiving');
    expect(localValues.has('chat_peer')).toBe(true);
    await Messenger.cancelReceivingTransfer();
    expect(localValues.has('chat_peer')).toBe(false);
    expect(await Messenger.pendingPhoneMove()).toBeUndefined();
    await Messenger.register('second', secondCode);
    expect(await Messenger.getMessages('peer')).toEqual([]);
  });

  test('a failed erasure marker leaves all data intact, locks access and permits a single shared retry', async () => {
    jest.mocked(Store.saveValue).mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(Messenger.forgetMovedAccount()).rejects.toThrow('storage unavailable');
    expect(Store.deleteValue).not.toHaveBeenCalled();
    expect(Local.wipe).not.toHaveBeenCalled();
    await expect(Messenger.getAccount()).resolves.toBeNull();
    await expect(Messenger.register('second', secondCode)).rejects.toThrow(/erasing/i);
    await Promise.all([Messenger.forgetMovedAccount(), Messenger.forgetMovedAccount()]);
    expect(Local.wipe).toHaveBeenCalledTimes(1);
    await expect(Messenger.register('second', secondCode)).resolves.toMatchObject({ userId: 'account-b' });
  });

  test('a late prekey refill cannot write the previous account’s keys after a move', async () => {
    let finish!: (result: Awaited<ReturnType<typeof api.keyCount>>) => void;
    let fetching!: () => void;
    const started = new Promise<void>(resolve => { fetching = resolve; });
    jest.mocked(api.keyCount).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; fetching(); }));
    const refill = Messenger.replenishPreKeys();
    await started;
    await Messenger.forgetMovedAccount();
    await Messenger.register('second', secondCode);
    finish({ oneTimePreKeys: 0, oneTimeKemPreKeys: 0 });
    await expect(refill).rejects.toThrow('Account no longer active');
    expect(api.uploadOneTimes).not.toHaveBeenCalled();
  });

  test('the next account reads and recovers its own history for the same peer', async () => {
    const row = { id: 'a', isSent: true, text: 'first account', timestamp: 1 };
    await Local.write(key, [row]);
    expect(await Messenger.getMessages(peer)).toEqual([row]); // warm the confirmed cache
    await Messenger.forgetMovedAccount();
    await Messenger.register('second', secondCode);

    const own = { ...row, id: 'b', text: 'second account' };
    await Local.write(key, [{ ...own, pending: true }]);
    expect(await Messenger.getMessages(peer)).toEqual([{ ...own, textOutcome: 'delivery uncertain' }]);
  });

  test('moving the same account back cannot replay a photo queued before erasure', async () => {
    await editJobs(account.userId, jobs => ({ ...jobs, pendingPosts: [{
      transfer: 'before-move',
      envelope: { recipientUserId: peer, recipientDeviceId: 1, recipientIdentityKey: 'old', type: 'RATCHET', content: 'old' },
    }] }));
    await Messenger.forgetMovedAccount();
    const offer = await Messenger.startReceivingTransfer();
    jest.mocked(api.transferHistory).mockResolvedValueOnce(archive(Messenger.parseTransferQr(offer.qr)!, account));
    jest.mocked(api.completeTransfer).mockResolvedValueOnce(account);
    await expect(Messenger.completeReceivingTransfer()).resolves.toEqual(account);
    jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([]);
    await Messenger.pollMessages();
    expect(api.sendEnvelope).not.toHaveBeenCalled();
  });

  test('a poll started by the erased account cannot append its late inbox page', async () => {
    let fetched!: () => void, deliver!: (page: Awaited<ReturnType<typeof api.pendingEnvelopes>>) => void;
    const started = new Promise<void>(r => { fetched = r; });
    const page = new Promise<Awaited<ReturnType<typeof api.pendingEnvelopes>>>(r => { deliver = r; });
    jest.mocked(api.pendingEnvelopes).mockImplementationOnce(() => { fetched(); return page; });
    const poll = Messenger.pollMessages();
    await started;
    await Messenger.forgetMovedAccount();
    await Messenger.register('second', secondCode);
    jest.mocked(call).mockImplementation((async (op: string) => {
      if (op === 'inspect') return { initial: true };
      if (op === 'respond') return { session: 'fixture', fingerprint: 'fp', text: 'first account' };
      throw Error('Unexpected crypto operation');
    }) as typeof call);
    deliver([{ id: 1, type: 'INITIAL', senderUserId: peer, senderDeviceId: 1,
      recipientUserId: 'account-a', recipientDeviceId: 1, content: 'fixture' }]);
    await poll;
    expect(await Messenger.getMessages(peer)).toEqual([]);
    expect(api.acknowledge).not.toHaveBeenCalled();
  });

  test('an in-flight append and a queued append cannot repopulate the erased chat or preview', async () => {
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>(r => { entered = r; });
    const resume = new Promise<void>(r => { release = r; });
    jest.mocked(Local.write).mockImplementationOnce(async (name, value) => {
      expect(name).toBe(key);
      entered(); await resume;
      localValues.set(name, value);
    });
    const sends = Promise.allSettled(['in flight', 'queued'].map(text => Messenger.sendText(peer, text)));
    await started;
    const erase = Messenger.forgetMovedAccount();
    await new Promise(r => setTimeout(r, 0)); // let erasure proceed up to any pending-write barrier
    release(); await erase;
    await Messenger.register('second', secondCode);
    await sends;
    expect(localValues.has(key)).toBe(false);
    expect(await Messenger.getMessages(peer)).toEqual([]);
    expect(await Messenger.getContacts()).toEqual([]);
  });
});
