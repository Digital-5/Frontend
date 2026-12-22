import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import InboxProtection from '../src/components/InboxProtection';
import SettingsView from '../src/views/SettingsView';
import type { ThemePreference } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity',
  Alert: { alert: jest.fn() },
  AppState: {
    currentState: 'active',
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  StyleSheet: {
    create: (styles: Record<string, unknown>) => styles,
    flatten: (style: unknown) => {
      if (Array.isArray(style)) {
        return Object.assign({}, ...style.flat(Infinity).filter(Boolean));
      }
      return style;
    },
  },
  useColorScheme: () => 'dark',
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('../src/service/api', () => ({
  checkServer: jest.fn(async () => ({
    state: 'Reachable',
    durationMs: 12,
    checkedAt: Date.now(),
  })),
}));
jest.mock('../src/service/AppStats', () => ({
  getAppStats: () => ({ appVersion: '1.0.0', appBuildNumber: '1', appId: 'app.d5.test' }),
}));
jest.mock('../src/service/config', () => ({
  DEFAULT_API_URL: 'https://example.com',
  getApiUrl: () => 'https://example.com',
  setApiUrl: jest.fn(async (value: string) => value || 'https://example.com'),
}));
jest.mock('../src/service/crashLog', () => ({
  loadCrashReport: jest.fn(async () => ''),
  clearCrashReport: jest.fn(async () => {}),
}));
jest.mock('../src/components/ErrorDetails', () => () => null);

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true, __DEV__: true });

const THEME_OPTIONS: ThemePreference[] = ['system', 'light', 'dark'];
const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

test('large inbox actions use the first available width and reflow without reloading requests', async () => {
  const onReadRequests = jest.fn(async () => [{ senderId: 's1', username: 'reader', requestId: 'request-1' }]);
  render(<InboxProtection actions={{
    onReadProtection: async () => true, onReadRequests,
    onEnableProtection: jest.fn(), onAccept: jest.fn(), onDecline: jest.fn(), onBlock: jest.fn(),
  }} />);

  fireEvent(screen.getByText('Checking inbox controls…'), 'layout', { nativeEvent: { layout: { width: 248 } } });
  const actions = await screen.findAllByLabelText(/request from reader$/);
  expect(actions).toHaveLength(3);
  for (const action of actions) expect(action).toHaveStyle({ flexBasis: '100%' });

  fireEvent(screen.getByText('Incoming delivery requests'), 'layout', { nativeEvent: { layout: { width: 568 } } });
  for (const action of actions) expect(action).not.toHaveStyle({ flexBasis: '100%' });
  expect(onReadRequests).toHaveBeenCalledTimes(1);
});

describe('SettingsView Appearance Color mode buttons', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps consistent equal-flex centered styling and single-line labels across themePreference switches', async () => {
    jest.useFakeTimers();
    const onChangeTheme = jest.fn(async () => {});

    const renderSettings = (themePreference: ThemePreference) => (
      <ThemeContext.Provider value={themePreference === 'light' ? 'light' : 'dark'}>
        <SettingsView
          account={null}
          inboxActions={{ onReadProtection: jest.fn(), onEnableProtection: jest.fn(), onReadRequests: jest.fn(),
            onAccept: jest.fn(), onDecline: jest.fn(), onBlock: jest.fn() }}
          lastError=""
          onClearError={() => {}}
          onError={() => {}}
          themePreference={themePreference}
          onChangeTheme={onChangeTheme}
          onBack={() => {}}
        />
      </ThemeContext.Provider>
    );

    const { rerender } = render(renderSettings('system'));
    await act(async () => {});

    for (const activeOption of THEME_OPTIONS) {
      rerender(renderSettings(activeOption));
      await act(async () => {});

      const radios = screen.UNSAFE_getAllByProps({ accessibilityRole: 'radio' });
      expect(radios).toHaveLength(3);

      for (const option of THEME_OPTIONS) {
        const label = screen.getByText(THEME_LABELS[option]);
        expect(label.props.numberOfLines).toBe(1);
        expect(label.props.adjustsFontSizeToFit).toBe(true);
        expect(label.props.minimumFontScale).toBe(0.85);

        const button = radios[THEME_OPTIONS.indexOf(option)];
        expect(button.props.accessibilityState.checked).toBe(option === activeOption);
        expect(Array.isArray(button.props.style)).toBe(true);

        const flatStyle = StyleSheet.flatten(button.props.style);
        expect(flatStyle).toMatchObject({
          flex: 1,
          minWidth: 0,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 8,
          paddingVertical: 12,
        });
      }
    }

    fireEvent.press(screen.getByText('Light'));
    await act(async () => {});
    expect(onChangeTheme).toHaveBeenCalledWith('light');
  });
});
