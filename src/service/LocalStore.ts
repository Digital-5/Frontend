// Fast storage for chats, contacts and bookkeeping. Values live in memory and
// are written behind to files in the app's private directory, encrypted with a
// random key kept in SecureStore. Encryption runs in the background crypto
// engine, so neither reads nor writes block the UI.
import * as FS from 'expo-file-system/legacy';
import { call } from '../crypto/engine';
import * as Store from './StoreKeys';

const VAULT_KEY = 'vault_key';
const dir = `${FS.documentDirectory}vault/`;

type State = { version: number; saved: number; loop: Promise<void> | null; waiters: Waiter[] };
type Waiter = { version: number; resolve: () => void; reject: (e: unknown) => void };

const cache = new Map<string, unknown>();
const loading = new Map<string, Promise<unknown>>();
const states = new Map<string, State>();
let keyPromise: Promise<string> | null = null;
let dirReady: Promise<void> | null = null;

function vaultKey(): Promise<string> {
  keyPromise ??= (async () => {
    const existing = await Store.getValue(VAULT_KEY);
    if (existing) return existing;
    const key = await call('newVaultKey', {});
    await Store.saveValue(VAULT_KEY, key);
    return key;
  })();
  keyPromise.catch(() => { keyPromise = null; });
  return keyPromise;
}

function ensureDir(): Promise<void> {
  dirReady ??= FS.makeDirectoryAsync(dir, { intermediates: true }).catch(async (e: unknown) => {
    const info = await FS.getInfoAsync(dir);
    if (!info.exists) {
      dirReady = null;
      throw e;
    }
  });
  return dirReady;
}

const fileOf = (name: string) => `${dir}${name}.bin`;

async function load<T>(name: string, fallback: T): Promise<T> {
  const path = fileOf(name);
  if ((await FS.getInfoAsync(path)).exists) {
    const data = await FS.readAsStringAsync(path);
    return JSON.parse(await call('open', { key: await vaultKey(), data })) as T;
  }
  // One-time migration from the previous, much slower SecureStore layout.
  const legacy = await Store.getValue(name);
  if (legacy === null) return fallback;
  const value = JSON.parse(legacy) as T;
  if (!cache.has(name)) cache.set(name, value);
  await write(name, cache.get(name));
  await Store.deleteValue(name);
  return cache.get(name) as T;
}

/** Returns the cached value, loading it once from disk. Do not mutate the result. */
export async function read<T>(name: string, fallback: T): Promise<T> {
  if (cache.has(name)) return cache.get(name) as T;
  let pending = loading.get(name);
  if (!pending) {
    pending = load(name, fallback).then((value) => {
      if (!cache.has(name)) cache.set(name, value);
      return cache.get(name);
    }).finally(() => loading.delete(name));
    loading.set(name, pending);
  }
  return (await pending) as T;
}

export function peek<T>(name: string): T | undefined {
  return cache.get(name) as T | undefined;
}

/** Updates the value immediately; the promise resolves once it is on disk. */
export function write(name: string, value: unknown): Promise<void> {
  cache.set(name, value);
  let state = states.get(name);
  if (!state) {
    state = { version: 0, saved: 0, loop: null, waiters: [] };
    states.set(name, state);
  }
  const s = state;
  const version = ++s.version;
  const done = new Promise<void>((resolve, reject) => s.waiters.push({ version, resolve, reject }));
  if (!s.loop) {
    s.loop = persist(name, s).finally(() => { s.loop = null; });
  }
  return done;
}

async function persist(name: string, s: State) {
  try {
    while (s.saved < s.version) {
      const version = s.version;
      const plaintext = JSON.stringify(cache.get(name));
      const sealed = await call('seal', { key: await vaultKey(), plaintext });
      await ensureDir();
      const tmp = `${fileOf(name)}.tmp`;
      await FS.writeAsStringAsync(tmp, sealed);
      await FS.moveAsync({ from: tmp, to: fileOf(name) });
      s.saved = version;
      s.waiters = s.waiters.filter((w) => {
        if (w.version > version) return true;
        w.resolve();
        return false;
      });
    }
  } catch (e) {
    console.warn(`Saving ${name} failed`, e);
    const waiters = s.waiters;
    s.waiters = [];
    // Forget unsaved versions so the next write retries.
    s.saved = s.version;
    waiters.forEach((w) => w.reject(e));
  }
}
