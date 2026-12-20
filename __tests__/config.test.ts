import * as FS from 'expo-file-system/legacy';
import { loadThemeMode, saveThemeMode } from '../src/service/config';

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

test('defaults to the existing dark mode and reloads both saved choices', async () => {
  await expect(loadThemeMode()).resolves.toBe('dark');
  await saveThemeMode('light');
  await expect(loadThemeMode()).resolves.toBe('light');
  await saveThemeMode('dark');
  await expect(loadThemeMode()).resolves.toBe('dark');
});

test('reports an invalid stored mode', async () => {
  await FS.writeAsStringAsync('/mock/settings.theme', 'invalid');
  await expect(loadThemeMode()).rejects.toThrow('Invalid saved appearance setting.');
});
