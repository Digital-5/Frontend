import * as Local from './LocalStore';
import type { PhotoDescriptor } from './PhotoProtocol';

// LocalStore.peek/read can see in-flight and even rejected writes. Load before
// staging and only publish the new value once the storage promise has resolved.
const confirmed = new Map<string, Promise<unknown>>();
const writes = new Map<string, Promise<unknown>>();
// A queued edit may not have reached Local.write yet. Close admission and
// drain the higher-level queue before wiping the files and their cached rows.
let wiping = false;
export async function wipeChatFiles(): Promise<void> {
  wiping = true;
  try {
    await Promise.allSettled([...writes.values()]);
    await Local.wipe();
  } finally {
    confirmed.clear();
    wiping = false;
  }
}

export function committed<T>(name: string, fallback: T): Promise<T> {
  if (wiping) return Promise.reject(new Error('Erasing local files'));
  let read = confirmed.get(name);
  if (!read) {
    read = Local.read(name, fallback).catch(error => { confirmed.delete(name); throw error; });
    confirmed.set(name, read);
  }
  return read as Promise<T>;
}
export function updateFile<T>(name: string, fallback: T, edit: (old: T) => T): Promise<void> {
  if (wiping) return Promise.reject(new Error('Erasing local files'));
  const run = async () => {
    const next = edit(await committed(name, fallback));
    await Local.write(name, next);
    confirmed.set(name, Promise.resolve(next));
  };
  const previous = writes.get(name) ?? Promise.resolve();
  const write = previous.then(run, run).finally(() => { if (writes.get(name) === write) writes.delete(name); });
  writes.set(name, write);
  return write;
}

// A receive-side file is itself the durable, authenticated result. Its binding
// and JPEG are written together; it can finish a receipt with no network bytes.
export type MediaFile = null | string | { jpeg: string; attempt: PhotoDescriptor };
export const readMedia = (name: string) => committed<MediaFile>(name, null);
export const writeMedia = (name: string, file: MediaFile) => updateFile<MediaFile>(name, null, () => file);
export function matches(file: MediaFile, d: PhotoDescriptor): file is { jpeg: string; attempt: PhotoDescriptor } {
  if (!file || typeof file === 'string') return false;
  const a = file.attempt;
  return a.id === d.id && a.transfer === d.transfer && a.proof === d.proof && a.key === d.key && a.expiresAt === d.expiresAt && a.caption === d.caption;
}
