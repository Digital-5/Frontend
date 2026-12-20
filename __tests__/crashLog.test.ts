import * as FS from 'expo-file-system/legacy';
import { clearCrashReport, installCrashHandler, loadCrashReport } from '../src/service/crashLog';

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'fixture:///', writeAsStringAsync: jest.fn(), readAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(), getInfoAsync: jest.fn(),
}));

const legacy = 'fixture:///last-crash.txt';
const raw = '00000000-0000-4000-8000-000000000017 2040-01-02T03:04:05Z\n'
  + 'Bearer synthetic.payload.signature key=fixture-key text=fixture-message';
const files = new Map<string, string>();
const previous = jest.fn();
const install = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  files.clear();
  Object.assign(globalThis, { ErrorUtils: { getGlobalHandler: () => previous, setGlobalHandler: install } });
  jest.mocked(FS.writeAsStringAsync).mockImplementation(async (path, text) => { files.set(path, text); });
  jest.mocked(FS.deleteAsync).mockImplementation(async (path) => { files.delete(path); });
  jest.mocked(FS.readAsStringAsync).mockImplementation(async (path) => files.get(path)!);
  jest.mocked(FS.getInfoAsync).mockImplementation(async (path) => files.has(path)
    ? { exists: true, isDirectory: false, uri: path, size: files.get(path)!.length, modificationTime: 0 }
    : { exists: false, isDirectory: false, uri: path });
});
afterEach(() => { jest.useRealTimers(); Reflect.deleteProperty(globalThis, 'ErrorUtils'); });

it.each([[true, 'Fatal uncaught error: 1'], [false, 'Non-fatal uncaught error: 1']] as const)(
  'persists only a count and delegates the original error (fatal=%s)', async (fatal, count) => {
    installCrashHandler();
    const error = new Error(raw);
    install.mock.calls[0][0](error, fatal);
    await jest.advanceTimersByTimeAsync(0);
    expect(previous).toHaveBeenCalledWith(error, fatal);
    expect([...files.values()]).toEqual([count]);
    expect(await loadCrashReport()).toBe(count);
    await clearCrashReport();
    expect(await loadCrashReport()).toBe('');
  },
);

it('removes the legacy report without reading its contents', async () => {
  files.set(legacy, raw);
  installCrashHandler();
  expect(await loadCrashReport()).toBe('');
  expect(files.has(legacy)).toBe(false);
  expect(FS.readAsStringAsync).not.toHaveBeenCalled();
});

it('never returns unexpected file contents, even with a valid prefix', async () => {
  installCrashHandler();
  install.mock.calls[0][0](new Error(raw), true);
  await jest.advanceTimersByTimeAsync(0);
  const [path] = jest.mocked(FS.writeAsStringAsync).mock.calls[0];
  files.set(path, `Fatal uncaught error: 1\n${raw}`);
  expect(await loadCrashReport()).toBe('');
});

it('still delegates a fatal error if storage stalls', async () => {
  jest.mocked(FS.writeAsStringAsync).mockImplementation(() => new Promise(() => {}));
  installCrashHandler();
  const error = new Error(raw);
  install.mock.calls[0][0](error, true);
  await jest.advanceTimersByTimeAsync(1500);
  expect(previous).toHaveBeenCalledTimes(1);
  expect(previous).toHaveBeenCalledWith(error, true);
});

it('still delegates if the write fails', async () => {
  jest.mocked(FS.writeAsStringAsync).mockRejectedValueOnce(new Error('fixture write failure'));
  installCrashHandler();
  const error = new Error(raw);
  install.mock.calls[0][0](error, false);
  await jest.advanceTimersByTimeAsync(0);
  expect(previous).toHaveBeenCalledTimes(1);
  expect(previous).toHaveBeenCalledWith(error, false);
});
