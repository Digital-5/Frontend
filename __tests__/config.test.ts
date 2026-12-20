import * as FS from 'expo-file-system/legacy';
import { loadThemePreference, saveThemePreference } from '../src/service/config';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo/virtual/env', () => ({ env: {} }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}));
jest.mock('expo-file-system/legacy', () => {
  const storage = new Map<string, string>();
  return {
    documentDirectory: '/mock/',
    getInfoAsync: async (key: string) => ({ exists: storage.has(key) }),
    readAsStringAsync: async (key: string) => storage.get(key),
    writeAsStringAsync: async (key: string, value: string) => { storage.set(key, value); },
  };
});

test('defaults to the system appearance and reloads every saved choice', async () => {
  await expect(loadThemePreference()).resolves.toBe('system');
  await saveThemePreference('light');
  await expect(loadThemePreference()).resolves.toBe('light');
  await saveThemePreference('dark');
  await expect(loadThemePreference()).resolves.toBe('dark');
  await saveThemePreference('system');
  await expect(loadThemePreference()).resolves.toBe('system');
});

test('keeps a choice saved before system mode existed', async () => {
  await FS.writeAsStringAsync('/mock/settings.theme', 'light');
  await expect(loadThemePreference()).resolves.toBe('light');
});

test('reports an invalid stored mode', async () => {
  await FS.writeAsStringAsync('/mock/settings.theme', 'invalid');
  await expect(loadThemePreference()).rejects.toThrow('Invalid saved appearance setting.');
});
