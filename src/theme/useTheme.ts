import { createContext, useContext } from 'react';
import { palettes, type ThemeColors, type ThemeMode } from './lucidColors';

export const ThemeContext = createContext<ThemeMode>('dark');
export const useTheme = () => useContext(ThemeContext);

export function themedStyles<T>(create: (colors: ThemeColors) => T) {
  const styles = { dark: create(palettes.dark), light: create(palettes.light) };
  return function useStyles() {
    return styles[useTheme()];
  };
}
