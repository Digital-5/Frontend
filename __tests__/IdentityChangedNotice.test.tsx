import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import IdentityChangedNotice from '../src/components/IdentityChangedNotice';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => {
  const React = require('react');
  const animation = { start: () => {}, stop: () => {} };
  return {
    View: 'View', Text: 'Text',
    Pressable: ({ style, ...props }: any) => React.createElement('View', { ...props, style: style({ pressed: false }) }),
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => [s].flat(Infinity).reduce((a: object, b) => ({ ...a, ...(b as object) }), {}) },
    Platform: { OS: 'web', select: (o: any) => o.default },
    LayoutAnimation: { configureNext: () => {}, Presets: {} },
    Easing: { out: () => () => 0, quad: () => 0 },
    Animated: {
      View: 'View',
      Value: class { interpolate() { return 0; } },
      spring: () => animation, timing: () => animation, sequence: () => animation, loop: () => animation,
    },
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const colorOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;

it.each<ThemeMode>(['light', 'dark'])('uses the %s palette for its text', (mode) => {
  render(
    <ThemeContext.Provider value={mode}>
      <IdentityChangedNotice name="Ada" fingerprint="1234 5678" timestamp={0} />
    </ThemeContext.Provider>,
  );
  fireEvent.press(screen.getByLabelText(/Show safety number/));

  expect(colorOf('Ada’s security code changed')).toBe(palettes[mode].onSurface);
  expect(colorOf('Viewing this number does not verify the contact')).toBe(palettes[mode].tertiaryText);
});
