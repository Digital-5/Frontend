// WARNING: On web platform, expo-secure-store falls back to unencrypted localStorage.
// Do not store private keys when running on web without additional encryption.
import * as SecureStore from 'expo-secure-store';
import { CHUNK_SIZE } from './ChunkedValue';

// SecureStore warns above ~2 KB per value and only allows [A-Za-z0-9._-] in keys.
// ML-KEM private keys and sessions are larger, so values are split into chunks.

const countKey = (key: string) => `${key}.n`;
const chunkKey = (key: string, i: number) => `${key}.c${i}`;

// Saves a value in Android Keystore / iOS Keychain backed storage.
// No biometric prompt: the app reads keys in the background while polling for messages.
export async function saveValue(key: string, value: string) {
  const chunks = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));
  const previous = Number((await SecureStore.getItemAsync(countKey(key))) ?? 0);
  for (let i = 0; i < chunks; i++) {
    await SecureStore.setItemAsync(chunkKey(key, i), value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
  }
  await SecureStore.setItemAsync(countKey(key), String(chunks));
  for (let i = chunks; i < previous; i++) {
    await SecureStore.deleteItemAsync(chunkKey(key, i));
  }
}

export async function getValue(key: string): Promise<string | null> {
  const count = await SecureStore.getItemAsync(countKey(key));
  if (count === null) return null;
  let value = '';
  for (let i = 0; i < Number(count); i++) {
    const part = await SecureStore.getItemAsync(chunkKey(key, i));
    if (part === null) return null;
    value += part;
  }
  return value;
}

export async function deleteValue(key: string) {
  const count = Number((await SecureStore.getItemAsync(countKey(key))) ?? 0);
  for (let i = 0; i < count; i++) {
    await SecureStore.deleteItemAsync(chunkKey(key, i));
  }
  await SecureStore.deleteItemAsync(countKey(key));
}
