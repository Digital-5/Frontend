import * as api from '../src/service/api';
import * as Messenger from '../src/service/Messenger';
import * as Store from '../src/service/StoreKeys';
import * as Local from '../src/service/LocalStore';
import { writeMedia } from '../src/service/ChatFiles';
import { editJobs, mediaKey, scope, uploadKey } from '../src/service/PhotoJobs';
import { encodeReply, REPLY_PREFIX } from '../src/service/ReplyProtocol';
import { call } from '../src/crypto/engine';

jest.mock('../src/service/PhotoApi', () => ({ enablePhotos: jest.fn() }));
jest.mock('../src/service/PhotoProtocol', () => ({
  newPhotoId: () => require('node:crypto').randomUUID(),
  decodePhoto: () => null,
  escapePhotoText: (text: string) => text,
  unescapePhotoText: (text: string) => text,
}));
jest.mock('../src/service/ChatFiles', () => {
  const actual = jest.requireActual('../src/service/ChatFiles');
  return {
    ...actual,
    writeMedia: jest.fn(actual.writeMedia),
  };
});
jest.mock('../src/crypto/engine', () => ({ call: jest.fn() }));
jest.mock('../src/service/LocalStore', () => {
  const values = new Map<string, unknown>();
  return {
    read: jest.fn(async (name: string, fallback: unknown) => (values.has(name) ? values.get(name) : fallback)),
    peek: jest.fn((name: string) => values.get(name)),
    write: jest.fn(async (name: string, value: unknown) => {
      if (value === null) values.delete(name);
      else values.set(name, value);
    }),
    __values: values,
  };
});
jest.mock('../src/service/api', () => {
  const actual = jest.requireActual('../src/service/api');
  return {
    ApiError: actual.ApiError,
    hasCode: actual.hasCode,
    IDENTITY_CHANGED: actual.IDENTITY_CHANGED,
    TRANSFER_IN_PROGRESS: actual.TRANSFER_IN_PROGRESS,
    textReplaySupported: async () => true, RETRY_WINDOW_SECONDS: actual.RETRY_WINDOW_SECONDS,
    fetchBundle: jest.fn(),
    lookupUsername: jest.fn(),
    pendingEnvelopes: jest.fn(),
    acknowledge: jest.fn(),
    sendEnvelope: jest.fn(),
    getInboxProtection: jest.fn(),
    setDeliveryGrant: jest.fn(),
  };
});
jest.mock('../src/service/StoreKeys', () => ({ getValue: jest.fn(), saveValue: jest.fn(), deleteValue: jest.fn() }));
jest.mock('../src/service/config', () => ({ DEVICE_ID: 1, getApiUrl: () => 'fixture' }));

const localValues = (Local as unknown as { __values: Map<string, unknown> }).__values;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let storeValues: Map<string, string>;
let encryptedTexts: string[];
let nextEnvelopeId = 100;

const resetChatsAndJobs = async (peer: string) => {
  await Messenger.clearChat(peer);
  localValues.delete(`photo_jobs_${scope('self')}`);
};

beforeEach(() => {
  encryptedTexts = [];
  jest.mocked(writeMedia).mockClear();
  const values = new Map([
    ['account', JSON.stringify({ userId: 'self', username: 'alice' })],
    ['identity', 'identity'],
    ['session_peer', 'session-main'],
    ['sessionold_peer_0', 'session-old-0'],
    ['crossed_peer', 'session-crossed'],
  ]);
  storeValues = values;
  jest.mocked(Store.getValue).mockImplementation(async (key) => values.get(key) ?? null);
  jest.mocked(Store.saveValue).mockImplementation(async (key, value) => { values.set(key, value); });
  jest.mocked(Store.deleteValue).mockImplementation(async (key) => { values.delete(key); });
  jest.mocked(api.lookupUsername).mockResolvedValue({ userId: 'peer', username: 'bob123' });
  jest.mocked(api.sendEnvelope).mockResolvedValue({} as never);
  jest.mocked(api.acknowledge).mockResolvedValue({} as never);
  jest.mocked(api.getInboxProtection).mockReset().mockResolvedValue(false);
  jest.mocked(api.setDeliveryGrant).mockReset().mockResolvedValue(undefined);
  jest.mocked(call).mockImplementation((async (op: string, args: { text?: string }) => {
    if (op === 'authToken') return 'auth';
    if (op === 'sessionPeer') return { remoteIdentityKey: 'peer-key', fingerprint: 'fp' };
    if (op === 'inspect') return { initial: false };
    if (op === 'decrypt') return { session: 'session-main', text: 'hello', fingerprint: 'fp' };
    if (op === 'encrypt') {
      if (args.text !== undefined) encryptedTexts.push(args.text);
      return { session: 'session-main', content: 'ct', type: 'RATCHET', fingerprint: 'fp', remoteIdentityKey: 'peer-key' };
    }
    throw new Error(`unexpected op ${op}`);
  }) as typeof call);
});

test('sendText encodes replyTo onto E2EE wire payload and escapes literal reply prefixes', async () => {
  await resetChatsAndJobs('peer');
  await Messenger.startChat('bob123');
  const replyTo = { id: 'orig-1', author: 'Bob', snippet: 'See you soon' };
  await Messenger.sendText('peer', 'On my way!', replyTo);

  expect(encryptedTexts[0]).toBe(encodeReply('On my way!', replyTo));
  const messages = await Messenger.getMessages('peer');
  expect(messages.at(-1)).toMatchObject({
    text: 'On my way!',
    isSent: true,
    replyTo,
  });

  const literal = `${REPLY_PREFIX}{"v":1,"t":"not-a-reply","r":{"a":"Mallory","s":"x"}}`;
  await Messenger.sendText('peer', literal);
  expect(encryptedTexts[1]).toBe(`D5:rtext:${literal}`);
});

test('pollMessages decodes inbound reply and populates empty contact preview even if timestamp ties', async () => {
  await resetChatsAndJobs('peer');
  await Messenger.startChat('bob123');
  // Force empty lastMessage with a future updatedAt to test the 1ms contact-preview race fix.
  const future = Date.now() + 60_000;
  await Local.write('contacts', [
    { userId: 'peer', name: 'Bob', username: 'bob123', lastMessage: '', updatedAt: future, unread: 0 },
  ]);

  const replyWire = encodeReply('Decoded reply text', {
    id: 'sent-1',
    author: 'Alice',
    snippet: 'Original question',
  });
  const baseImpl = jest.mocked(call).getMockImplementation()!;
  jest.mocked(call).mockImplementation((async (op: string, args: { text?: string }) => {
    if (op === 'decrypt') return { session: 'session-main', text: replyWire, fingerprint: 'fp' };
    return baseImpl(op as never, args as never);
  }) as typeof call);

  const envelopeId = nextEnvelopeId++;
  jest.mocked(api.pendingEnvelopes).mockResolvedValueOnce([
    {
      id: envelopeId,
      senderUserId: 'peer',
      senderUsername: 'bob123',
      senderDeviceId: 1,
      recipientUserId: 'self',
      recipientDeviceId: 1,
      type: 'RATCHET',
      content: 'enc-reply',
    },
  ]);

  await expect(Messenger.pollMessages()).resolves.toBe(1);
  const messages = await Messenger.getMessages('peer');
  expect(messages.at(-1)).toMatchObject({
    text: 'Decoded reply text',
    isSent: false,
    replyTo: { id: 'sent-1', author: 'Alice', snippet: 'Original question' },
  });
  const contact = (await Messenger.getContacts()).find((c) => c.userId === 'peer');
  expect(contact?.lastMessage).toBe('Decoded reply text');
  expect(contact?.updatedAt).toBe(future);
});

test('a rejected contact write cannot report a successful rename', async () => {
  const original = await Messenger.startChat('bob123');
  jest.mocked(Local.write).mockRejectedValueOnce(new Error('storage unavailable'));
  await expect(Messenger.renameContact('peer', 'New alias')).rejects.toThrow('storage unavailable');
  expect(await Messenger.getContacts()).toContainEqual(original);
});

test('a rejected contact rename does not notify subscribers with the uncommitted alias', async () => {
  await resetChatsAndJobs('peer');
  const original = await Messenger.startChat('bob123');
  await flush();

  let rejectWrite!: (error: Error) => void;
  const previousContacts = localValues.get('contacts');
  jest.mocked(Local.write).mockImplementationOnce((name, value) => {
    // Match LocalStore.write: optimistic cache publish followed by async persistence and rollback on failure.
    localValues.set(name, value);
    return new Promise<void>((_, reject) => {
      rejectWrite = (error) => {
        if (previousContacts === undefined) localValues.delete(name);
        else localValues.set(name, previousContacts);
        reject(error);
      };
    });
  });

  const observedNames: string[] = [];
  const subscriber = jest.fn(() => {
    void Messenger.getContacts().then((contacts) => {
      const peer = contacts.find((c) => c.userId === 'peer');
      if (peer) observedNames.push(peer.name);
    });
  });
  const unsubscribe = Messenger.subscribe(subscriber);
  try {
    const rename = Messenger.renameContact('peer', 'Uncommitted alias');
    // Drain loadContacts() and let any premature notify() timer and subscriber refresh run while persistence is pending.
    await flush();
    await flush();

    rejectWrite(new Error('disk full'));
    await expect(rename).rejects.toThrow('disk full');
    await flush();

    expect(observedNames).toEqual([]);
    expect(subscriber).not.toHaveBeenCalled();
    expect((await Messenger.getContacts()).find((c) => c.userId === 'peer')?.name).toBe(original.name);
  } finally {
    unsubscribe();
  }
});

test('Repro A: rejected renameContact with concurrent markRead never persists ghost alias', async () => {
  await resetChatsAndJobs('peer');
  await Local.write('contacts', [
    { userId: 'peer', name: 'Bob', username: 'bob123', lastMessage: 'Hi', updatedAt: 1000, unread: 2 },
  ]);
  await flush();

  let rejectRenameWrite!: (error: Error) => void;
  const committedBefore = localValues.get('contacts');
  jest.mocked(Local.write).mockImplementationOnce((name, value) => {
    // Simulate a pending write that optimistically updates values and only rolls back if still current.
    localValues.set(name, value);
    return new Promise<void>((_, reject) => {
      rejectRenameWrite = (error) => {
        if (localValues.get(name) === value) localValues.set(name, committedBefore);
        reject(error);
      };
    });
  });

  const rename = Messenger.renameContact('peer', 'Ghost alias');
  await flush();
  // Concurrent markRead starts while rename's write is still pending.
  const mark = Messenger.markRead('peer');
  await flush();

  rejectRenameWrite(new Error('disk full'));
  await expect(rename).rejects.toThrow('disk full');
  await mark;

  const contact = (await Messenger.getContacts()).find((c) => c.userId === 'peer');
  expect(contact).toMatchObject({ userId: 'peer', name: 'Bob', unread: 0 });
  const stored = (localValues.get('contacts') as Messenger.Contact[]).find((c) => c.userId === 'peer');
  expect(stored).toMatchObject({ userId: 'peer', name: 'Bob', unread: 0 });
});

test('Repro B: failing renameContact with concurrent getContacts never leaks ghost alias', async () => {
  await resetChatsAndJobs('peer');
  await Local.write('contacts', [
    { userId: 'peer', name: 'Bob', username: 'bob123', lastMessage: 'Hi', updatedAt: 1000, unread: 2 },
  ]);
  await flush();

  let rejectRenameWrite!: (error: Error) => void;
  const committedBefore = localValues.get('contacts');
  jest.mocked(Local.write).mockImplementationOnce((name, value) => {
    localValues.set(name, value);
    return new Promise<void>((_, reject) => {
      rejectRenameWrite = (error) => {
        if (localValues.get(name) === value) localValues.set(name, committedBefore);
        reject(error);
      };
    });
  });

  const rename = Messenger.renameContact('peer', 'Ghost alias');
  await flush();

  // Concurrent getContacts while rename persistence is still pending must not expose the uncommitted alias.
  const during = await Messenger.getContacts();
  expect(during.find((c) => c.userId === 'peer')?.name).toBe('Bob');

  rejectRenameWrite(new Error('disk full'));
  await expect(rename).rejects.toThrow('disk full');
  const after = await Messenger.getContacts();
  expect(after.find((c) => c.userId === 'peer')?.name).toBe('Bob');
});

test('deleteMessage removes a text message and recomputes contact lastMessage', async () => {
  await resetChatsAndJobs('peer');
  await Messenger.startChat('bob123');
  await Messenger.sendText('peer', 'First');
  await flush();
  await Messenger.sendText('peer', 'Second');
  await flush();

  const before = await Messenger.getMessages('peer');
  const first = before[0];
  const second = before[1];
  await Messenger.deleteMessage('peer', second.id);
  expect((await Messenger.getMessages('peer')).map((m) => m.id)).toEqual([first.id]);
  expect((await Messenger.getContacts()).find((c) => c.userId === 'peer')?.lastMessage).toBe('First');

  await Messenger.deleteMessage('peer', first.id);
  expect(await Messenger.getMessages('peer')).toEqual([]);
  expect((await Messenger.getContacts()).find((c) => c.userId === 'peer')?.lastMessage).toBe('');
});

test('deleteMessage on a photo message deletes its media and drops pending photo jobs', async () => {
  const photoId = 'photo-msg-1';
  const transfer = 'transfer-1';
  const incomingId = 'photo-in-1';
  const incomingTransfer = 'transfer-in-1';
  const peer = 'photoPeer';
  const jobKey = `photo_jobs_${scope('self')}`;
  await Local.write(`chat_${peer}`, [
    { id: photoId, text: 'Photo', isSent: true, timestamp: 1000, photo: { state: 'uploading', transfer } },
    { id: incomingId, text: 'Photo', isSent: false, timestamp: 2000, photo: { state: 'waiting', transfer: incomingTransfer } },
  ]);
  await Local.write('contacts', [
    { userId: peer, name: 'Photo Peer', lastMessage: 'Photo', updatedAt: 2000, unread: 0 },
  ]);
  await Local.write(uploadKey('self', transfer), 'encrypted-upload-blob');
  await editJobs('self', () => ({
    out: [
      {
        peer,
        timestamp: 1000,
        receiptHash: 'rh',
        previous: [],
        phase: 'post',
        recipientIdentityKey: 'pk',
        envelope: { recipientUserId: peer, recipientDeviceId: 1, type: 'RATCHET', content: 'x', recipientIdentityKey: 'pk' },
        descriptor: { v: 1, kind: 'photo', id: photoId, transfer, key: 'k', proof: 'p', expiresAt: 9999 },
      },
    ],
    incoming: [
      {
        peer,
        localId: incomingId,
        saved: false,
        descriptor: { v: 1, kind: 'photo', id: incomingId, transfer: incomingTransfer, key: 'k2', proof: 'p2', expiresAt: 9999 },
      },
    ],
    pendingPosts: [{ transfer, envelope: { recipientUserId: peer, recipientDeviceId: 1, type: 'RATCHET', content: 'x', recipientIdentityKey: 'pk' } }],
  }));

  await Messenger.deleteMessage(peer, photoId);
  expect(writeMedia).toHaveBeenCalledWith(mediaKey('self', peer, photoId), null);
  expect(localValues.has(uploadKey('self', transfer))).toBe(false);
  expect((await Messenger.getMessages(peer)).map((m) => m.id)).toEqual([incomingId]);
  expect((await Messenger.getContacts()).find((c) => c.userId === peer)?.lastMessage).toBe('Photo');
  expect(localValues.get(jobKey)).toEqual({
    out: [],
    incoming: [expect.objectContaining({ peer, localId: incomingId })],
    pendingPosts: [],
  });
});

test('clearChat wipes messages, media, and jobs, resets preview/unread, and preserves contact and session', async () => {
  await resetChatsAndJobs('peer');
  await Messenger.startChat('bob123');
  await Messenger.sendText('peer', 'Hello');
  await flush();
  await Local.write('contacts', [
    { userId: 'peer', name: 'Bob', username: 'bob123', lastMessage: 'Hello', updatedAt: Date.now(), unread: 3 },
  ]);

  await Messenger.clearChat('peer');
  expect(await Messenger.getMessages('peer')).toEqual([]);
  const contact = (await Messenger.getContacts()).find((c) => c.userId === 'peer');
  expect(contact).toMatchObject({ userId: 'peer', lastMessage: '', unread: 0 });
  expect(storeValues.get('session_peer')).toBe('session-main');
  expect(storeValues.get('sessionold_peer_0')).toBe('session-old-0');
  expect(storeValues.get('crossed_peer')).toBe('session-crossed');
});

test('deleteChat removes contact and messages while preserving Signal sessions', async () => {
  await resetChatsAndJobs('peer');
  await Messenger.startChat('bob123');
  await Messenger.sendText('peer', 'Goodbye');
  await flush();

  await Messenger.deleteChat('peer');
  expect(await Messenger.getMessages('peer')).toEqual([]);
  expect((await Messenger.getContacts()).find((c) => c.userId === 'peer')).toBeUndefined();
  expect(storeValues.get('session_peer')).toBe('session-main');
  expect(storeValues.get('sessionold_peer_0')).toBe('session-old-0');
  expect(storeValues.get('crossed_peer')).toBe('session-crossed');
});

describe('automatic reply permission on outgoing sends', () => {
  test('auto-grants reply permission in the background when inbox protection is enabled, and skips duplicate grants until revoked', async () => {
    storeValues.set('session_autoPeer', 'session-auto');
    jest.mocked(api.getInboxProtection).mockResolvedValue(true);

    await Messenger.sendText('autoPeer', 'Hello protected inbox');
    await flush();
    expect(api.getInboxProtection).toHaveBeenCalledWith('auth');
    expect(api.setDeliveryGrant).toHaveBeenCalledTimes(1);
    expect(api.setDeliveryGrant).toHaveBeenCalledWith('auth', 'autoPeer', true);

    // Second send to the same peer reuses the session auto-grant without hammering the relay.
    await Messenger.sendText('autoPeer', 'Follow-up message');
    await flush();
    expect(api.setDeliveryGrant).toHaveBeenCalledTimes(1);

    // Explicit revoke clears the cache so a later intentional send re-grants reply permission.
    await Messenger.setDeliveryGrant('autoPeer', false);
    expect(api.setDeliveryGrant).toHaveBeenLastCalledWith('auth', 'autoPeer', false);

    await Messenger.sendText('autoPeer', 'Messaging you again');
    await flush();
    expect(api.setDeliveryGrant).toHaveBeenLastCalledWith('auth', 'autoPeer', true);
    expect(api.setDeliveryGrant).toHaveBeenCalledTimes(3);
  });

  test('does not overwrite an explicit revoke that occurs while background inbox protection check is in flight', async () => {
    storeValues.set('session_racePeer', 'session-race');
    let resolveProtection!: (enabled: boolean) => void;
    jest.mocked(api.getInboxProtection).mockImplementationOnce(
      () => new Promise<boolean>((resolve) => { resolveProtection = resolve; }),
    );

    await Messenger.sendText('racePeer', 'Before revoke');
    await flush();
    // User explicitly stops allowing messages before the background protection check finishes.
    await Messenger.setDeliveryGrant('racePeer', false);
    expect(api.setDeliveryGrant).toHaveBeenCalledTimes(1);
    expect(api.setDeliveryGrant).toHaveBeenCalledWith('auth', 'racePeer', false);

    resolveProtection(true);
    await flush();
    await flush();
    // Stale auto-grant must NOT re-grant after the explicit revoke.
    expect(api.setDeliveryGrant).toHaveBeenCalledTimes(1);
  });

  test('skips auto-grant when inbox protection is disabled', async () => {
    storeValues.set('session_openPeer', 'session-open');
    jest.mocked(api.getInboxProtection).mockResolvedValue(false);

    await Messenger.sendText('openPeer', 'Hello open inbox');
    await flush();
    expect(api.getInboxProtection).toHaveBeenCalledWith('auth');
    expect(api.setDeliveryGrant).not.toHaveBeenCalled();
  });

  test.each([
    ['404 on getInboxProtection', () => { jest.mocked(api.getInboxProtection).mockRejectedValueOnce(new api.ApiError(404, 'Not found')); }],
    ['network error on getInboxProtection', () => { jest.mocked(api.getInboxProtection).mockRejectedValueOnce(new Error('offline')); }],
    ['404 on setDeliveryGrant', () => {
      jest.mocked(api.getInboxProtection).mockResolvedValueOnce(true);
      jest.mocked(api.setDeliveryGrant).mockRejectedValueOnce(new api.ApiError(404, 'Not found'));
    }],
    ['server error on setDeliveryGrant', () => {
      jest.mocked(api.getInboxProtection).mockResolvedValueOnce(true);
      jest.mocked(api.setDeliveryGrant).mockRejectedValueOnce(new api.ApiError(500, 'Server error'));
    }],
  ])('swallows %s so outgoing sends never fail', async (_label, setupError) => {
    const errPeer = `errPeer_${Math.random().toString(36).slice(2, 8)}`;
    storeValues.set(`session_${errPeer}`, 'session-err');
    setupError();

    await expect(Messenger.sendText(errPeer, 'Still delivered')).resolves.toBeUndefined();
    await flush();
    const sent = (await Messenger.getMessages(errPeer)).at(-1);
    expect(sent).toMatchObject({ text: 'Still delivered', isSent: true, pending: undefined, failed: undefined });
  });
});
