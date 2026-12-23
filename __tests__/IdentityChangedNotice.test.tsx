import { fireEvent, render, screen } from '@testing-library/react-native';
import { Animated, LayoutAnimation, StyleSheet } from 'react-native';
import IdentityChangedNotice from '../src/components/IdentityChangedNotice';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => {
  const React = require('react');
  const animation = { start: () => {}, stop: () => {} };
  return {
    View: 'View', Text: 'Text',
    Pressable: ({ style, ...props }: any) => React.createElement('View', { accessible: true, ...props, style: style({ pressed: false }) }),
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => [s].flat(Infinity).reduce((a: object, b) => ({ ...a, ...(b as object) }), {}) },
    Platform: { OS: 'ios', select: (o: any) => o.ios ?? o.default },
    LayoutAnimation: { configureNext: jest.fn(), Presets: { easeInEaseOut: {} } },
    Easing: { out: () => () => 0, quad: () => 0 },
    Animated: {
      View: 'View',
      Value: class { interpolate() { return 0; } },
      spring: jest.fn(() => animation),
      timing: jest.fn(() => animation),
      sequence: () => animation,
      loop: jest.fn(() => animation),
    },
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const colorOf = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;

beforeEach(() => jest.clearAllMocks());

const notice = <IdentityChangedNotice name="Ada" fingerprint="1234 5678" timestamp={0} />;

it('shows a historical notice without entrance or pulse motion, even after remounting', () => {
  const firstMount = render(notice);
  expect(screen.getByText('Ada’s security code changed')).toBeVisible();
  firstMount.unmount();
  render(notice);
  expect(screen.getByText('Ada’s security code changed')).toBeVisible();

  expect(Animated.spring).not.toHaveBeenCalled();
  expect(Animated.timing).not.toHaveBeenCalled();
  expect(Animated.loop).not.toHaveBeenCalled();
});

it('opens and closes the safety number without layout animation on native', () => {
  render(notice);
  expect(screen.queryByLabelText('Safety number 1234, 5678')).toBeNull();

  const showButton = screen.getByRole('button', { name: /Show safety number/, expanded: false });
  expect(showButton.props.accessibilityState).toEqual({ expanded: false });
  fireEvent.press(showButton);
  expect(screen.getByLabelText('Safety number 1234, 5678')).toBeVisible();
  expect(screen.getByText(/Use Compare security codes to check the current identity/)).toBeVisible();
  expect(screen.getByText('Viewing this number does not verify the contact')).toBeVisible();

  const hideButton = screen.getByRole('button', { name: /Hide safety number/, expanded: true });
  expect(hideButton.props.accessibilityState).toEqual({ expanded: true });
  fireEvent.press(hideButton);
  expect(screen.queryByLabelText('Safety number 1234, 5678')).toBeNull();
  expect(
    screen.getByRole('button', { name: /Show safety number/, expanded: false }).props.accessibilityState,
  ).toEqual({ expanded: false });
  expect(LayoutAnimation.configureNext).not.toHaveBeenCalled();
});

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
