import { useEffect } from 'react';
import { act, renderAsync, renderHookAsync } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { requireNativeModule } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { useScreenSecurity } from '../src/views/useScreenSecurity';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: { currentState: 'active', addEventListener: jest.fn() },
}));
jest.mock('expo', () => ({ requireNativeModule: jest.fn() }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }));
jest.mock('expo-screen-capture', () => {
  mockLoadCapture();
  return mockCapture;
});

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const setProtectedAsync = jest.fn<Promise<void>, [boolean]>();
const mockLoadCapture = jest.fn();
const mockCapture = {
  preventScreenCaptureAsync: jest.fn<Promise<void>, [string]>(),
  allowScreenCaptureAsync: jest.fn<Promise<void>, [string]>(),
  enableAppSwitcherProtectionAsync: jest.fn<Promise<void>, [number]>(),
  disableAppSwitcherProtectionAsync: jest.fn<Promise<void>, []>(),
};
const storage = jest.mocked(SecureStore);
const start = (sensitive = false) => renderHookAsync(useScreenSecurity, { initialProps: sensitive });
const remove = jest.fn();
const preferences = new Map<string, string>();
let appState: (state: AppStateStatus) => void;

function deferred() {
  let finish!: () => void;
  const promise = new Promise<void>(resolve => { finish = resolve; });
  return { promise, finish };
}

beforeEach(() => {
  jest.resetAllMocks();
  Platform.OS = 'android';
  jest.mocked(AppState.addEventListener).mockImplementation((_event, listener) => {
    appState = listener;
    return { remove };
  });
  preferences.clear();
  storage.getItemAsync.mockImplementation(async key => preferences.get(key) ?? null);
  storage.setItemAsync.mockImplementation(async (key, value) => { preferences.set(key, value); });
  jest.mocked(requireNativeModule).mockReturnValue({ setProtectedAsync });
  setProtectedAsync.mockResolvedValue();
  mockCapture.preventScreenCaptureAsync.mockResolvedValue();
  mockCapture.allowScreenCaptureAsync.mockResolvedValue();
  mockCapture.enableAppSwitcherProtectionAsync.mockResolvedValue();
  mockCapture.disableAppSwitcherProtectionAsync.mockResolvedValue();
});

test('the default is on; no frame mounts before confirmation or remounts when a mandatory view opts out', async () => {
  const protection = deferred();
  setProtectedAsync.mockReturnValueOnce(protection.promise);
  const mounted = jest.fn();
  const unmounted = jest.fn();
  let gate!: ReturnType<typeof useScreenSecurity>;
  function Settings() {
    useEffect(() => { mounted(); return () => { unmounted(); }; }, []);
    return null;
  }
  function Shell({ sensitive }: { sensitive: boolean }) {
    gate = useScreenSecurity(sensitive);
    return gate.ready ? <Settings /> : null;
  }

  const shell = await renderAsync(<Shell sensitive={false} />);
  expect(mounted).not.toHaveBeenCalled();
  await act(async () => protection.finish());
  expect(gate.setting?.enabled).toBe(true);
  await shell.rerenderAsync(<Shell sensitive />);
  await act(() => gate.setting!.onChange(false));
  expect(gate.setting?.enabled).toBe(false);
  expect(mounted).toHaveBeenCalledTimes(1);
  expect(unmounted).not.toHaveBeenCalled();
  expect(requireNativeModule).toHaveBeenCalledWith('D5ScreenSecurity');
  expect(setProtectedAsync.mock.calls).toEqual([[true]]);
  expect(mockLoadCapture).not.toHaveBeenCalled();
  await shell.unmountAsync();
  const next = await start();
  expect(next.result.current.setting?.enabled).toBe(false);
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false], [false]]);
});

test('an optional setting stays mounted while switching, but a rapid protected return waits for re-arming', async () => {
  const { result, rerenderAsync } = await start();
  const release = deferred();
  const rearm = deferred();
  setProtectedAsync.mockReturnValueOnce(release.promise).mockReturnValueOnce(rearm.promise);
  let change!: Promise<void>;
  await act(async () => { change = result.current.setting!.onChange(false); });
  expect(result.current.ready).toBe(true);
  expect(result.current.setting?.busy).toBe(true);
  await rerenderAsync(true);
  expect(result.current.ready).toBe(false);
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false]]);
  await act(async () => { release.finish(); await change; });
  expect(result.current.ready).toBe(false);
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false], [true]]);
  await act(async () => rearm.finish());
  expect(result.current.ready).toBe(true);
  expect(result.current.setting?.enabled).toBe(false);
  await rerenderAsync(false);
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
});

test('a missing Android module fails closed with no fallback to screenshot monitoring', async () => {
  jest.mocked(requireNativeModule).mockImplementationOnce(() => { throw new Error('internal'); });
  const { result } = await start(true);
  expect(result.current.ready).toBe(false);
  expect(result.current.error).toMatch(/try again/i);
  expect(result.current.error).not.toContain('internal');
  expect(mockLoadCapture).not.toHaveBeenCalled();
  await act(async () => result.current.retry());
  expect(setProtectedAsync).toHaveBeenCalledWith(true);
  expect(result.current).toMatchObject({ ready: true, error: null });
});

test('iOS clears Expo’s failed tag and waits for a real native retry', async () => {
  Platform.OS = 'ios';
  const retry = deferred();
  const native = jest.fn().mockRejectedValueOnce(new Error('internal')).mockReturnValueOnce(retry.promise);
  const tags = new Set<string>();
  mockCapture.preventScreenCaptureAsync.mockImplementation(async key => {
    if (tags.has(key)) return;
    tags.add(key);
    await native();
  });
  mockCapture.allowScreenCaptureAsync.mockImplementation(async key => { tags.delete(key); });
  const { result } = await start(true);
  expect(result.current.ready).toBe(false);
  expect(result.current.error).toMatch(/try again/i);
  expect(tags.size).toBe(0);
  await act(async () => result.current.retry());
  expect(result.current.ready).toBe(false);
  expect(native).toHaveBeenCalledTimes(2);
  await act(async () => retry.finish());
  expect(result.current).toMatchObject({ ready: true, error: null });
});

test('storage failure gates startup; failed opt-out never releases or reports success', async () => {
  storage.getItemAsync.mockRejectedValueOnce(new Error('internal'));
  const { result } = await start();
  expect(result.current.ready).toBe(false);
  expect(result.current.error).toMatch(/try again/i);
  await act(async () => result.current.retry());
  storage.setItemAsync.mockRejectedValueOnce(new Error('internal'));
  await act(async () => {
    await expect(result.current.setting!.onChange(false)).rejects.toThrow(/could not change/i);
  });
  expect(result.current).toMatchObject({ ready: true, setting: { enabled: true, busy: false } });
  expect(setProtectedAsync).not.toHaveBeenCalledWith(false);
});

test('a failed native release restores the saved choice and protection before reporting failure', async () => {
  const { result } = await start();
  setProtectedAsync.mockRejectedValueOnce(new Error('internal'));
  await act(async () => {
    await expect(result.current.setting!.onChange(false)).rejects.toThrow(/could not change/i);
  });
  expect(preferences.get(storage.getItemAsync.mock.calls[0][0])).toBe('true');
  expect(result.current).toMatchObject({ ready: true, setting: { enabled: true, busy: false } });
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false], [true]]);
});

test('a failed opt-in keeps optional settings available but still blocks mandatory views', async () => {
  storage.getItemAsync.mockResolvedValueOnce('false');
  const { result, rerenderAsync } = await start();
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
  setProtectedAsync.mockRejectedValue(new Error('internal'));
  await act(async () => {
    await expect(result.current.setting!.onChange(true)).rejects.toThrow(/could not change/i);
  });
  expect(storage.setItemAsync).not.toHaveBeenCalled();
  expect(result.current).toMatchObject({ ready: true, setting: { enabled: false, busy: false } });
  await rerenderAsync(true);
  expect(result.current.ready).toBe(false);
  expect(result.current.error).toMatch(/try again/i);
});

test('an unmounted shell cannot release the next shell’s protection', async () => {
  const old = deferred();
  setProtectedAsync.mockReturnValueOnce(old.promise);
  const first = await start(true);
  await first.unmountAsync();
  const second = await start(true);
  expect(second.result.current.ready).toBe(false);
  await act(async () => old.finish());
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false], [true]]);
  expect(second.result.current.ready).toBe(true);
});

test('iOS waits for app switcher protection and covers inactive content without unmounting it', async () => {
  Platform.OS = 'ios';
  storage.getItemAsync.mockResolvedValueOnce('false');
  const blur = deferred();
  mockCapture.enableAppSwitcherProtectionAsync.mockReturnValueOnce(blur.promise);
  const { result, rerenderAsync, unmountAsync } = await start(true);
  expect(mockCapture.enableAppSwitcherProtectionAsync).toHaveBeenCalledWith(1);
  expect(requireNativeModule).not.toHaveBeenCalled();
  expect(result.current.ready).toBe(false);
  await act(async () => blur.finish());
  act(() => appState('inactive'));
  expect(result.current).toMatchObject({ covered: true, ready: true });
  act(() => appState('active'));
  expect(result.current).toMatchObject({ covered: false, ready: true });
  await rerenderAsync(false);
  act(() => appState('background'));
  expect(result.current.covered).toBe(false);
  expect(mockCapture.disableAppSwitcherProtectionAsync).toHaveBeenCalledTimes(1);
  expect(mockCapture.allowScreenCaptureAsync).toHaveBeenCalledWith(mockCapture.preventScreenCaptureAsync.mock.calls[0][0]);
  await unmountAsync();
  expect(remove).toHaveBeenCalled();
});

test('the web preview needs no native APIs or setting', async () => {
  Platform.OS = 'web';
  const { result } = await start(true);
  expect(result.current).toMatchObject({ ready: true, covered: false, setting: undefined, error: null });
  expect(AppState.addEventListener).not.toHaveBeenCalled();
  expect(storage.getItemAsync).not.toHaveBeenCalled();
  expect(requireNativeModule).not.toHaveBeenCalled();
  expect(mockCapture.preventScreenCaptureAsync).not.toHaveBeenCalled();
});
