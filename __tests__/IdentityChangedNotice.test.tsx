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

const hexToRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb: number[]) => rgb.reduce((sum, c, i) => {
  const s = c / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
}, 0);
const contrastRatio = (fg: string, bg: string) => {
  const [dark, light] = [luminance(hexToRgb(fg)), luminance(hexToRgb(bg))].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

it('renders expanded safety number outside the disclosure Pressable with aria-expanded so selecting hex groups never collapses it', () => {
  render(notice);
  const disclosure = screen.getByRole('button', { name: /Show safety number/, expanded: false });
  expect(disclosure.props['aria-expanded']).toBe(false);

  fireEvent.press(disclosure);
  const openDisclosure = screen.getByRole('button', { name: /Hide safety number/, expanded: true });
  expect(openDisclosure.props['aria-expanded']).toBe(true);

  const safetyNumber = screen.getByLabelText('Safety number 1234, 5678');
  let cursor = safetyNumber.parent;
  while (cursor) {
    expect(cursor).not.toBe(openDisclosure);
    expect(cursor.props.accessibilityRole).not.toBe('button');
    cursor = cursor.parent;
  }

  // Pressing the safety number or a hex group must leave the notice expanded.
  fireEvent.press(screen.getByText('1234'));
  expect(screen.getByLabelText('Safety number 1234, 5678')).toBeVisible();
  expect(screen.getByRole('button', { name: /Hide safety number/, expanded: true })).toBeTruthy();
});

it.each<ThemeMode>(['light', 'dark'])('uses high-contrast action gradient stops with onAction icon color in %s mode', (mode) => {
  render(
    <ThemeContext.Provider value={mode}>
      <IdentityChangedNotice name="Ada" fingerprint="1234 5678" timestamp={0} />
    </ThemeContext.Provider>,
  );
  const colors = palettes[mode];
  const phoneIcon = screen.UNSAFE_getByProps({ name: 'phone-portrait-outline' });
  const gradient = phoneIcon.parent!;
  expect(gradient.props.colors).toEqual([colors.actionGradientStart, colors.primaryDim]);
  expect(phoneIcon.props.color).toBe(colors.onAction);
  for (const stop of gradient.props.colors as string[]) {
    expect(contrastRatio(phoneIcon.props.color, stop)).toBeGreaterThanOrEqual(4.5);
  }
});

it('hides decorative icons from the accessibility tree and does not clip long titles with numberOfLines', () => {
  const { Ionicons } = jest.requireMock<typeof import('@expo/vector-icons')>('@expo/vector-icons');
  render(
    <IdentityChangedNotice
      name="Maximilian-Alexander Schmidt de la Cruz"
      fingerprint="1234 5678"
      timestamp={0}
    />,
  );
  fireEvent.press(screen.getByRole('button', { name: /Show safety number/ }));

  const title = screen.getByText('Maximilian-Alexander Schmidt de la Cruz’s security code changed');
  expect(title.props.numberOfLines).toBeUndefined();

  const icons = screen.UNSAFE_getAllByType(Ionicons);
  expect(icons).toHaveLength(4);
  for (const icon of icons) {
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
    expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(icon.props['aria-hidden']).toBe(true);
  }
});
