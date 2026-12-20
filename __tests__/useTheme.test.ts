import { renderHook } from '@testing-library/react-native';
import { useColorScheme } from 'react-native';
import { useThemeMode } from '../src/theme/useTheme';
import type { ThemePreference } from '../src/theme/lucidColors';

jest.mock('react-native', () => ({ useColorScheme: jest.fn() }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

test('system follows the OS appearance live and falls back to dark when it is unknown', () => {
  jest.mocked(useColorScheme).mockReturnValue('light');
  const { result, rerender } = renderHook(() => useThemeMode('system'));
  expect(result.current).toBe('light');
  jest.mocked(useColorScheme).mockReturnValue('dark');
  rerender({});
  expect(result.current).toBe('dark');
  jest.mocked(useColorScheme).mockReturnValue(null);
  rerender({});
  expect(result.current).toBe('dark');
});

test('an explicit choice ignores the OS appearance', () => {
  jest.mocked(useColorScheme).mockReturnValue('dark');
  const { result, rerender } = renderHook((preference: ThemePreference) => useThemeMode(preference), { initialProps: 'light' });
  expect(result.current).toBe('light');
  jest.mocked(useColorScheme).mockReturnValue('light');
  rerender('dark');
  expect(result.current).toBe('dark');
});
