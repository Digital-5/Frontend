import { Platform } from 'react-native';
import * as FS from 'expo-file-system/legacy';

const legacyFile = `${FS.documentDirectory}last-crash.txt`;
const file = `${FS.documentDirectory}last-crash-count.txt`;
const supported = Platform.OS !== 'web' && !!FS.documentDirectory;
const fatalCount = 'Fatal uncaught error: 1';
const nonFatalCount = 'Non-fatal uncaught error: 1';

// Settings shows only the most recent crash, so its category has count one.
export function installCrashHandler(): void {
  if (!supported) return;
  // Older versions stored messages and stacks. Remove without reading them.
  void FS.deleteAsync(legacyFile, { idempotent: true }).catch(() => undefined);
  if (typeof ErrorUtils === 'undefined') return;
  const previous = ErrorUtils.getGlobalHandler();
  ErrorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
    const written = FS.writeAsStringAsync(file, isFatal ? fatalCount : nonFatalCount).catch(() => undefined);
    const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
    void Promise.race([written, timeout]).then(() => previous(error, isFatal));
  });
}

export async function loadCrashReport(): Promise<string> {
  if (!supported) return '';
  const info = await FS.getInfoAsync(file);
  if (!info.exists) return '';
  const report = await FS.readAsStringAsync(file);
  return report === fatalCount || report === nonFatalCount ? report : '';
}

export async function clearCrashReport(): Promise<void> {
  if (supported) await Promise.all([file, legacyFile].map(path => FS.deleteAsync(path, { idempotent: true })));
}
