import { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';
import { palettes, type ThemeColors, type ThemeMode, type ThemePreference } from './lucidColors';

export const ThemeContext = createContext<ThemeMode>('dark');
export const useTheme = () => useContext(ThemeContext);

// Re-renders when the OS appearance changes; an unknown OS scheme falls back to dark.
export function useThemeMode(preference: ThemePreference): ThemeMode {
  const scheme = useColorScheme();
  if (preference !== 'system') return preference;
  return scheme === 'light' ? 'light' : 'dark';
}

export function themedStyles<T>(create: (colors: ThemeColors) => T) {
  const styles = { dark: create(palettes.dark), light: create(palettes.light) };
  return function useStyles() {
    return styles[useTheme()];
  };
}
