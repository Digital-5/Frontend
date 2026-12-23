import React from 'react';
import { renderAsync, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from '@expo-google-fonts/roboto';
import App from '../App';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s },
  View: 'View',
}));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('react-native-safe-area-context', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) =>
      React.createElement('View', { testID: 'safe-area-provider' }, children),
  };
});
jest.mock('@expo-google-fonts/roboto', () => ({
  Roboto_100Thin: 1,
  Roboto_100Thin_Italic: 2,
  Roboto_300Light: 3,
  Roboto_300Light_Italic: 4,
  Roboto_400Regular: 5,
  Roboto_400Regular_Italic: 6,
  Roboto_500Medium: 7,
  Roboto_500Medium_Italic: 8,
  Roboto_700Bold: 9,
  Roboto_700Bold_Italic: 10,
  Roboto_900Black: 11,
  Roboto_900Black_Italic: 12,
  useFonts: jest.fn(),
}));
jest.mock('@expo-google-fonts/manrope', () => ({
  Manrope_600SemiBold: 13,
  Manrope_700Bold: 14,
  Manrope_800ExtraBold: 15,
}));
jest.mock('@expo-google-fonts/inter', () => ({
  Inter_400Regular: 16,
  Inter_500Medium: 17,
  Inter_600SemiBold: 18,
  Inter_700Bold: 19,
}));
jest.mock('../src/views/AppShell', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: () => React.createElement('View', { testID: 'app-shell' }),
  };
});
jest.mock('../src/crypto/CryptoHost', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: () => React.createElement('View', { testID: 'crypto-host' }),
  };
});

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const mockedUseFonts = jest.mocked(useFonts);
const mockedHideAsync = jest.mocked(SplashScreen.hideAsync);
const mockedPreventAutoHideAsync = jest.mocked(SplashScreen.preventAutoHideAsync);

beforeEach(() => {
  Platform.OS = 'android';
  mockedUseFonts.mockReset();
  mockedHideAsync.mockClear();
});

describe('App startup font gate', () => {
  it('keeps the splash screen up and does not mount AppShell while fonts are pending', async () => {
    mockedUseFonts.mockReturnValue([false, null]);

    await renderAsync(<App />);

    expect(mockedPreventAutoHideAsync).toHaveBeenCalledTimes(1);
    expect(mockedHideAsync).not.toHaveBeenCalled();
    expect(screen.getByTestId('crypto-host')).toBeTruthy();
    expect(screen.queryByTestId('safe-area-provider')).toBeNull();
    expect(screen.queryByTestId('app-shell')).toBeNull();
  });

  it('dismisses the splash screen and mounts AppShell with system font fallback when font loading fails', async () => {
    mockedUseFonts.mockReturnValue([false, null]);
    const view = await renderAsync(<App />);

    expect(mockedHideAsync).not.toHaveBeenCalled();
    expect(screen.queryByTestId('app-shell')).toBeNull();

    mockedUseFonts.mockReturnValue([false, new Error('font load failed')]);
    await view.rerenderAsync(<App />);

    expect(mockedHideAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('crypto-host')).toBeTruthy();
    expect(screen.getByTestId('safe-area-provider')).toBeTruthy();
    expect(screen.getByTestId('app-shell')).toBeTruthy();
  });

  it('dismisses the splash screen and mounts AppShell once fonts finish loading', async () => {
    mockedUseFonts.mockReturnValue([true, null]);

    await renderAsync(<App />);

    expect(mockedHideAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('crypto-host')).toBeTruthy();
    expect(screen.getByTestId('safe-area-provider')).toBeTruthy();
    expect(screen.getByTestId('app-shell')).toBeTruthy();
  });

  it('swallows SplashScreen.hideAsync rejections without an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      mockedUseFonts.mockReturnValue([true, null]);
      mockedHideAsync.mockRejectedValueOnce(new Error('already hidden'));

      await renderAsync(<App />);
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

      expect(mockedHideAsync).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('app-shell')).toBeTruthy();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('swallows SplashScreen.preventAutoHideAsync rejections at module load without an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      mockedPreventAutoHideAsync.mockRejectedValueOnce(new Error('prevent failed'));
      jest.isolateModules(() => {
        require('../App');
      });
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });

      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
