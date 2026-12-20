import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as FS from 'expo-file-system/legacy';
import type { ThemePreference } from '../theme/lucidColors';

// Override with EXPO_PUBLIC_API_URL (e.g. http://192.168.1.20:8080/api/v1 for a physical phone).
// 10.0.2.2 is the Android emulator's alias for the host machine.
const DEFAULT_HOST = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';

export const DEFAULT_API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? `http://${DEFAULT_HOST}:8080/api/v1`;
export const DEVICE_ID = 1;
export const POLL_INTERVAL_MS = 3000;

const API_URL_KEY = 'settings.apiUrl';
const THEME_KEY = 'settings.theme';
const THEME_FILE = `${FS.documentDirectory}settings.theme`;
let currentApiUrl = DEFAULT_API_URL;

export async function loadThemePreference(): Promise<ThemePreference> {
  let saved: string | null;
  if (Platform.OS === 'web') {
    saved = localStorage.getItem(THEME_KEY);
  } else {
    const info = await FS.getInfoAsync(THEME_FILE);
    saved = info.exists ? await FS.readAsStringAsync(THEME_FILE) : null;
  }
  if (saved === 'system' || saved === 'light' || saved === 'dark') return saved;
  if (saved !== null) throw new Error('Invalid saved appearance setting.');
  return 'system';
}

export async function saveThemePreference(preference: ThemePreference): Promise<void> {
  if (Platform.OS === 'web') localStorage.setItem(THEME_KEY, preference);
  else await FS.writeAsStringAsync(THEME_FILE, preference);
}

export const getApiUrl = () => currentApiUrl;

export async function loadApiUrl(): Promise<string> {
  const saved = await SecureStore.getItemAsync(API_URL_KEY);
  if (saved) currentApiUrl = saved;
  return currentApiUrl;
}

// An empty string resets to the default.
export async function setApiUrl(url: string): Promise<string> {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    await SecureStore.deleteItemAsync(API_URL_KEY);
    currentApiUrl = DEFAULT_API_URL;
    return currentApiUrl;
  }
  if (!/^https?:\/\/.+/i.test(cleaned)) throw new Error('URL must start with http:// or https://');
  await SecureStore.setItemAsync(API_URL_KEY, cleaned);
  currentApiUrl = cleaned;
  return currentApiUrl;
}
