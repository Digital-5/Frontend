import { Platform } from 'react-native';
import * as FS from 'expo-file-system/legacy';
import {
  loadThemePreference,
  loadVerboseDeliveryLabels,
  saveThemePreference,
  saveVerboseDeliveryLabels,
} from '../src/service/config';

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

test('defaults verbose delivery labels to false and reloads saved native values', async () => {
  await expect(loadVerboseDeliveryLabels()).resolves.toBe(false);
  await saveVerboseDeliveryLabels(true);
  await expect(loadVerboseDeliveryLabels()).resolves.toBe(true);
  await saveVerboseDeliveryLabels(false);
  await expect(loadVerboseDeliveryLabels()).resolves.toBe(false);
});

test('reports an invalid stored verbose delivery labels value', async () => {
  await FS.writeAsStringAsync('/mock/settings.verboseDeliveryLabels', 'maybe');
  await expect(loadVerboseDeliveryLabels()).rejects.toThrow('Invalid saved delivery labels setting.');
});

test('persists verbose delivery labels in localStorage on web', async () => {
  const originalOs = Platform.OS;
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: mockStorage });
  (Platform as { OS: string }).OS = 'web';
  try {
    await expect(loadVerboseDeliveryLabels()).resolves.toBe(false);
    await saveVerboseDeliveryLabels(true);
    await expect(loadVerboseDeliveryLabels()).resolves.toBe(true);
    await saveVerboseDeliveryLabels(false);
    await expect(loadVerboseDeliveryLabels()).resolves.toBe(false);
    store.set('settings.verboseDeliveryLabels', 'invalid');
    await expect(loadVerboseDeliveryLabels()).rejects.toThrow('Invalid saved delivery labels setting.');
  } finally {
    (Platform as { OS: string }).OS = originalOs;
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
