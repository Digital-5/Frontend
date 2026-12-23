import { randomBytes } from 'node:crypto';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';

// Only the Expo boundaries are replaced. Files and SecureStore survive a cold
// launch; the module cache, promises and writer queues do not. No device keys.
const mockFiles = new Map<string, string>();
const mockDirs = new Set<string>();
const mockSecure = new Map<string, string>();
const root = 'file:///docs/vault/';
const mockImages: Map<string, string>[] = [];
const mockSnapshot = () => { mockImages.push(new Map(mockFiles)); };
const mockWrite = jest.fn(async (path: string, data: string) => {
  mockFiles.set(path, data.slice(0, Math.floor(data.length / 2))); mockSnapshot();
  mockFiles.set(path, data); mockSnapshot();
});
const mockMove = jest.fn(async ({ from, to }: { from: string; to: string }) => {
  if (mockFiles.delete(to)) mockSnapshot(); // real iOS unlink-before-rename boundary
  if (!mockFiles.has(from)) throw Error('Missing source');
  mockFiles.set(to, mockFiles.get(from)!); mockFiles.delete(from); mockSnapshot();
});
const mockUnlink = jest.fn(async (p: string) => { mockFiles.delete(p); mockSnapshot(); });
const mockGet = jest.fn(async (n: string) => mockSecure.get(n) ?? null);
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  getInfoAsync: async (p: string) => ({ exists: mockFiles.has(p) || mockDirs.has(p) }),
  makeDirectoryAsync: async (p: string) => { mockDirs.add(p); },
  readDirectoryAsync: async (p: string) => Array.from(mockFiles.keys()).filter(k => k.startsWith(p)).map(k => k.slice(p.length)),
  writeAsStringAsync: mockWrite, moveAsync: mockMove,
  readAsStringAsync: async (p: string) => { if (!mockFiles.has(p)) throw Error('Missing file'); return mockFiles.get(p)!; },
  deleteAsync: mockUnlink,
}));
jest.mock('../src/service/StoreKeys', () => ({
  getValue: mockGet,
  saveValue: async (n: string, v: string) => { mockSecure.set(n, v); },
  deleteValue: async (n: string) => { mockSecure.delete(n); },
}));
function mockSeal(key: string, plaintext: string) {
  const nonce = randomBytes(24);
  return Buffer.concat([nonce, xchacha20poly1305(Buffer.from(key, 'base64'), nonce).encrypt(Buffer.from(plaintext))]).toString('base64');
}
async function mockCall(op: string, args: { key: string; plaintext: string; data: string }) {
  if (op === 'newVaultKey') return randomBytes(32).toString('base64');
  if (op === 'seal') return mockSeal(args.key, args.plaintext);
  if (op !== 'open') throw Error('Unexpected crypto operation');
  const raw = Buffer.from(args.data, 'base64');
  return Buffer.from(xchacha20poly1305(Buffer.from(args.key, 'base64'), raw.subarray(0, 24)).decrypt(raw.subarray(24))).toString();
}
jest.mock('../src/crypto/engine', () => ({ call: mockCall }));
function launch(): typeof import('../src/service/LocalStore') {
  jest.resetModules(); return jest.requireActual('../src/service/LocalStore');
}
function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}
function restore(files: Map<string, string>) {
  mockFiles.clear(); files.forEach((v, k) => mockFiles.set(k, v));
}
beforeEach(() => {
  mockFiles.clear(); mockDirs.clear(); mockSecure.clear(); mockImages.length = 0;
});

test.each([0, 1, 2])('every filesystem cut after %i commits recovers the prior record or complete successor', async commits => {
  const key = 'photo_jobs_self';
  const local = launch();
  for (let i = 1; i <= commits; i++) await local.write(key, i);
  mockImages.length = 0;
  await launch().write(key, commits + 1);
  expect(mockImages.length).toBeGreaterThan(0);
  for (const image of [...mockImages]) {
    restore(image);
    expect([commits, commits + 1]).toContain(await launch().read(key, 0));
  }
});

test('an immediately chained same-key write is flushed, not stranded on the previous writer', async () => {
  const local = launch();
  await local.write('journal', 1);
  await local.write('journal', 2);
  expect(await launch().read('journal', null)).toBe(2);
});

test('a short write that reports success must not acknowledge or replace the old value', async () => {
  const local = launch();
  await local.write('receipt', 'committed');
  mockWrite.mockImplementationOnce(async (p, data) => { mockFiles.set(p, data.slice(0, -8)); });
  await expect(launch().write('receipt', 'later')).rejects.toThrow();
  expect(await launch().read('receipt', null)).toBe('committed');
});

test('an orphaned encrypted legacy temp is recovered if the old iOS move already unlinked its target', async () => {
  const vault = randomBytes(32).toString('base64');
  mockSecure.set('vault_key', vault);
  mockFiles.set(`${root}jobs.bin.tmp`, mockSeal(vault, JSON.stringify(['pending'])));
  expect(await launch().read('jobs', [])).toEqual(['pending']);
});

test('a torn legacy migration temp cannot mask the committed SecureStore value', async () => {
  mockSecure.set('vault_key', randomBytes(32).toString('base64'));
  mockSecure.set('jobs', JSON.stringify(['old']));
  mockFiles.set(`${root}jobs.bin.tmp`, 'incomplete');
  expect(await launch().read('jobs', [])).toEqual(['old']);
  expect(mockSecure.has('jobs')).toBe(false);
  expect(await launch().read('jobs', [])).toEqual(['old']);
});

test('failed SecureStore migration retains its source and can retry on the next read', async () => {
  mockSecure.set('jobs', JSON.stringify(['old']));
  const local = launch();
  mockWrite.mockRejectedValueOnce(Error('storage full'));
  await expect(local.read('jobs', [])).rejects.toThrow('storage full');
  expect(mockSecure.has('jobs')).toBe(true);
  expect(await local.read('jobs', [])).toEqual(['old']);
  expect(mockSecure.has('jobs')).toBe(false);
});

test('a valid encrypted record from one peer cannot be read under another peer’s key', async () => {
  await launch().write('peer_1', 'one');
  const first = new Map(mockFiles);
  await launch().write('peer_10', 'two');
  const source = [...first.values()].find(v => v.length > 0)!;
  for (const [p, v] of mockFiles) if (!first.has(p) && v.length > 0) mockFiles.set(p, source);
  await expect(launch().read('peer_10', null)).rejects.toThrow();
  expect(await launch().read('peer_1', null)).toBe('one');
});

test('missing vault credentials fail a cold authenticated read without replacing the key', async () => {
  await launch().write('jobs', 1);
  const original = mockSecure.get('vault_key')!;
  mockSecure.delete('vault_key');
  const cold = launch();
  await expect(cold.read('jobs', 0)).rejects.toThrow();
  expect(mockSecure.has('vault_key')).toBe(false);
  mockSecure.set('vault_key', original);
  expect(await cold.read('jobs', 0)).toBe(1);
});

test('uncommitted ciphertext and tampered committed ciphertext never supply a value', async () => {
  await launch().write('jobs', 'old');
  const snapshot = new Map(mockFiles);
  const path = [...mockFiles.keys()].find(p => mockFiles.get(p)!.length)!;
  const bytes = Buffer.from(mockFiles.get(path)!, 'base64');
  bytes[bytes.length - 8] ^= 1;
  mockFiles.set(path, bytes.toString('base64'));
  mockSecure.set('jobs', JSON.stringify('stale'));
  await expect(launch().read('jobs', 'absent')).rejects.toThrow();
  restore(snapshot);
  mockWrite.mockImplementationOnce(async (p, data) => { mockFiles.set(p, data); throw Error('write failed'); });
  const local = launch();
  await expect(local.write('jobs', 'new')).rejects.toThrow();
  expect(await local.read('jobs', null)).toBe('old');
  expect(await launch().read('jobs', null)).toBe('old');
});

test('post-publication garbage collection failure does not report a rejected commit', async () => {
  await launch().write('media', 'first');
  await launch().write('media', 'second');
  mockUnlink.mockRejectedValueOnce(Error('cleanup failed'));
  await expect(launch().write('media', null)).resolves.toBeUndefined();
  expect(await launch().read('media', 'missing')).toBeNull();
});

test('a missing vault key cannot be regenerated by writing a previously unrelated peer', async () => {
  await launch().write('a', 'saved');
  mockSecure.delete('vault_key');
  await expect(launch().write('b', 'later')).rejects.toThrow();
  expect(mockSecure.has('vault_key')).toBe(false);
});

test('a selector unlink that did not take effect cannot authorize removing the current generation', async () => {
  const local = launch();
  await local.write('receipt', 'prior');
  mockUnlink.mockResolvedValueOnce(undefined);
  await expect(local.write('receipt', null)).rejects.toThrow();
  expect(await launch().read('receipt', null)).toBe('prior');
});

test('a selector unlink that took effect before throwing is recognized as committed', async () => {
  const local = launch();
  await local.write('receipt', 'prior');
  mockUnlink.mockImplementationOnce(async p => { mockFiles.delete(p); throw Error('lost completion'); });
  await local.write('receipt', null);
  expect(await launch().read('receipt', 'absent')).toBeNull();
});

test('values with no JSON representation cannot replace an authenticated record', async () => {
  const local = launch();
  await local.write('json', 'committed');
  await expect(local.write('json', { toJSON: () => undefined })).rejects.toThrow();
  expect(await launch().read('json', null)).toBe('committed');
});

test('canonical legacy file precedes temp; null replaces both without deleting a prefix peer', async () => {
  const vault = randomBytes(32).toString('base64');
  mockSecure.set('vault_key', vault);
  const a = `${root}a.bin`, b = `${root}a.bin.tmp.bin`;
  mockFiles.set(a, mockSeal(vault, '1'));
  mockFiles.set(`${a}.tmp`, mockSeal(vault, '2'));
  mockFiles.set(b, mockSeal(vault, '3'));
  const local = launch();
  expect(await local.read('a', 0)).toBe(1);
  await local.write('a', null);
  expect(mockFiles.has(a) || mockFiles.has(`${a}.tmp`)).toBe(false);
  expect(await launch().read('a', 0)).toBeNull();
  expect(await launch().read('a.bin.tmp', 0)).toBe(3);
});

test('migration racing a newer same-key write cannot resurrect stale SecureStore data', async () => {
  const local = launch(), entered = gate(), resume = gate();
  mockSecure.set('jobs', JSON.stringify('legacy'));
  mockGet.mockImplementationOnce(async n => { entered.release(); await resume.wait; return mockSecure.get(n) ?? null; });
  const read = local.read('jobs', null);
  await entered.wait;
  const save = local.write('jobs', null);
  resume.release();
  await Promise.all([read, save]);
  expect(mockSecure.has('jobs')).toBe(false);
  expect(await launch().read('jobs', 'missing')).toBeNull();
});

test('same-key retries wait for a failed write but independent peers can commit', async () => {
  const local = launch(), entered = gate(), resume = gate();
  mockWrite.mockImplementationOnce(async () => { entered.release(); await resume.wait; throw Error('interrupted'); });
  const rejected = expect(local.write('a', 'first')).rejects.toThrow('interrupted');
  await entered.wait;
  const retry = local.write('a', 'second');
  expect(local.peek('a')).toBe('second');
  await local.write('b', 'other');
  expect(await launch().read('b', null)).toBe('other');
  resume.release();
  await Promise.all([rejected, retry]);
  expect(await launch().read('a', null)).toBe('second');
});

test('in-flight and failed writes do not leak uncommitted values through read()', async () => {
  const local = launch(), entered = gate(), resume = gate();
  await local.write('contacts', 'committed-bob');
  mockWrite.mockImplementationOnce(async () => { entered.release(); await resume.wait; throw Error('disk full'); });

  const failed = expect(local.write('contacts', 'ghost-alias')).rejects.toThrow('disk full');
  await entered.wait;

  // Concurrent read() while write is in flight must return the committed value, never the uncommitted one.
  expect(await local.read('contacts', null)).toBe('committed-bob');

  resume.release();
  await failed;
  expect(await local.read('contacts', null)).toBe('committed-bob');
  expect(local.peek('contacts')).toBe('committed-bob');
  expect(await launch().read('contacts', null)).toBe('committed-bob');
});
