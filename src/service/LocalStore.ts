import * as FS from 'expo-file-system/legacy';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { call } from '../crypto/engine';
import * as Store from './StoreKeys';

const VAULT_KEY = 'vault_key';
const legacyDir = `${FS.documentDirectory}vault/`;
const dir = `${FS.documentDirectory}vault-v2/`;
const tag = 'LocalStore:2:'; // deliberately not valid JSON in the legacy format
const cache = new Map<string, { value: unknown }>();
const pending = new Map<string, { value: unknown }>();
const tails = new Map<string, Promise<unknown>>();
let keyPromise: Promise<string> | undefined;
let dirReady: Promise<void> | undefined;

function validate(name: string) {
  if (!FS.documentDirectory) throw new Error('Private local files unavailable');
  if (!name || /[^A-Za-z0-9._-]/.test(name) || name === VAULT_KEY) throw new Error('Invalid local storage key');
}

function vaultKey(allowCreate = false): Promise<string> {
  keyPromise ??= (async () => {
    const existing = await Store.getValue(VAULT_KEY);
    if (existing) return existing;
    // Never silently rotate the shared key if protected storage is unavailable.
    // Directory listings are needed only on first provisioning, not normal I/O.
    if (!allowCreate) throw new Error('Vault key unavailable');
    for (const folder of [dir, legacyDir]) {
      if (await exists(folder) && (await FS.readDirectoryAsync(folder)).length) throw new Error('Vault key unavailable');
    }
    const key = await call('newVaultKey', {});
    await Store.saveValue(VAULT_KEY, key);
    return key;
  })().catch(e => { keyPromise = undefined; throw e; });
  return keyPromise;
}

// Serialize disk reads (including migration), writes and cleanup within this JS
// runtime, but never make one peer wait for another peer's disk operations.
function ordered<T>(name: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(name) ?? Promise.resolve();
  const next = previous.then(task, task);
  tails.set(name, next);
  const release = () => { if (tails.get(name) === next) tails.delete(name); };
  void next.then(release, release);
  return next;
}

const exists = async (path: string) => (await FS.getInfoAsync(path)).exists;
const unlink = (path: string) => FS.deleteAsync(path, { idempotent: true });
// Fixed-size, case-fold-safe filenames. Never enumerate or prefix-delete new records.
const baseOf = (name: string) => `${dir}${bytesToHex(sha256(utf8ToBytes(name)))}`;
const activeSlot = async (base: string) => await exists(`${base}.flip`) ? 1 : 0;

async function legacyFiles(name: string) {
  const bin = `${name}.bin`, tmp = `${bin}.tmp`;
  if (!await exists(legacyDir + bin) && !await exists(legacyDir + tmp)) return [];
  // getInfo alone can match a differently cased peer on a case-insensitive volume.
  const names = await FS.readDirectoryAsync(legacyDir);
  return [bin, tmp].filter(file => names.includes(file)).map(file => legacyDir + file);
}

// The *existence* of a zero-byte file selects slot 1; absence selects 0. Only
// touch the inactive slot until its ciphertext has been read back in full.
// Creating/unlinking a directory entry has no partial pointer contents, even
// on iOS where Expo moveAsync unlinks an existing destination before renaming.
// A process death at any cut selects the old or complete new record. This is
// not a cross-process lock or an fsync guarantee against hardware power loss.
async function replace(name: string, value: unknown) {
  dirReady ??= FS.makeDirectoryAsync(dir, { intermediates: true }).catch(async e => {
    if (!await exists(dir)) throw e;
  }).catch(e => { dirReady = undefined; throw e; });
  await dirReady;
  const base = baseOf(name);
  const old = await activeSlot(base);
  const slot = 1 - old;
  const path = `${base}.${slot}`;
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('Expected a JSON value');
  const sealed = await call('seal', { key: await vaultKey(true), plaintext: header(name, slot) + json });
  await FS.writeAsStringAsync(path, sealed);
  if (await FS.readAsStringAsync(path) !== sealed) throw new Error('Incomplete local storage write');
  const flip = `${base}.flip`;
  // A native error can arrive after the directory entry changed. Only its
  // observed state decides the commit, not the completion of the native call.
  await (slot === 1 ? FS.writeAsStringAsync(flip, '') : unlink(flip)).catch(() => {});
  if (await activeSlot(base) !== slot) throw new Error('Local storage commit failed');
  // Garbage collection cannot undo (or report failure of) a published commit.
  await unlink(`${base}.${old}`).catch(() => {});
  for (const file of await legacyFiles(name).catch(() => [])) await unlink(file).catch(() => {});
}

// Names are validated ASCII; newlines delimit fields unambiguously. Bind both
// the logical key and destination inside the existing authenticated encryption.
const header = (name: string, slot: number) => `${tag}${name}\n${slot}\n`;

async function load<T>(name: string, fallback: T): Promise<T> {
  const base = baseOf(name);
  const slot = await activeSlot(base);
  const path = `${base}.${slot}`;
  if (slot === 1 || await exists(path)) {
    const data = await FS.readAsStringAsync(path);
    const plain = await call('open', { key: await vaultKey(), data });
    const prefix = header(name, slot);
    if (!plain.startsWith(prefix)) throw new Error('Invalid local storage record');
    return JSON.parse(plain.slice(prefix.length)) as T;
  }
  // Committed legacy sources win over a temp left during migration. Use the
  // authenticated temp only if iOS already unlinked the sole committed file.
  const [legacyFile] = await legacyFiles(name);
  const openLegacy = async (file: string) => {
    const data = await FS.readAsStringAsync(file);
    return JSON.parse(await call('open', { key: await vaultKey(), data })) as T;
  };
  if (legacyFile?.endsWith('.bin')) return openLegacy(legacyFile);
  const legacy = await Store.getValue(name);
  if (legacy === null) return legacyFile ? openLegacy(legacyFile) : fallback;
  const value = JSON.parse(legacy) as T;
  await replace(name, value);
  await Store.deleteValue(name);
  return value;
}

/** Committed value only; never returns an in-flight or rejected write. Do not mutate the result. */
export async function read<T>(name: string, fallback: T): Promise<T> {
  validate(name);
  if (cache.has(name)) return cache.get(name)!.value as T;
  return ordered(name, async () => {
    if (!cache.has(name)) {
      const value = await load(name, fallback);
      cache.set(name, { value });
    }
    return cache.get(name)!.value as T;
  });
}

export function peek<T>(name: string): T | undefined {
  return (pending.get(name) ?? cache.get(name))?.value as T | undefined;
}

/** Publish to `peek()` immediately; `read()` sees the new value only after commit. */
export async function write(name: string, value: unknown): Promise<void> {
  validate(name);
  const entry = { value };
  pending.set(name, entry);
  return ordered(name, async () => {
    try {
      await replace(name, value);
      cache.set(name, entry);
    } finally {
      if (pending.get(name) === entry) pending.delete(name);
    }
  });
}

/**
 * Deletes every local record and the vault key, e.g. after the account moved to a new phone.
 * Waits for pending writes first so none of them recreates a file afterwards.
 */
export async function wipe(): Promise<void> {
  await Promise.allSettled([...tails.values()]);
  cache.clear();
  pending.clear();
  for (const folder of [dir, legacyDir]) await FS.deleteAsync(folder, { idempotent: true });
  await Store.deleteValue(VAULT_KEY);
  keyPromise = undefined;
  dirReady = undefined;
}
