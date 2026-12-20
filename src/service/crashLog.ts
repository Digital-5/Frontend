import { Platform } from 'react-native';
import * as FS from 'expo-file-system/legacy';
import { errorDetails } from './errorDetails';

const file = `${FS.documentDirectory}last-crash.txt`;
const supported = Platform.OS !== 'web' && !!FS.documentDirectory;

// Uncaught errors usually kill a release build, so they are written to disk and
// shown in Settings on the next start.
export function installCrashHandler(): void {
  if (!supported || typeof ErrorUtils === 'undefined') return;
  const previous = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    const report = `${new Date().toISOString()} · ${isFatal ? 'Fatal' : 'Non-fatal'} uncaught error\n${errorDetails(error)}`;
    const written = FS.writeAsStringAsync(file, report).catch(() => undefined);
    const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
    void Promise.race([written, timeout]).then(() => previous(error, isFatal));
  });
}

export async function loadCrashReport(): Promise<string> {
  if (!supported) return '';
  const info = await FS.getInfoAsync(file);
  return info.exists ? FS.readAsStringAsync(file) : '';
}

export async function clearCrashReport(): Promise<void> {
  if (supported) await FS.deleteAsync(file, { idempotent: true });
}
