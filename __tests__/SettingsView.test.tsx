import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, KeyboardAvoidingView, Linking, Platform, Share, StyleSheet, Switch, ToastAndroid, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as ExpoNotifications from 'expo-notifications';
import InboxProtection from '../src/components/InboxProtection';
import { ApiError, checkServer, type BlockedContact, type DeliveryRequest, type ServerCheck } from '../src/service/api';
import { setApiUrl } from '../src/service/config';
import { clearCrashReport, loadCrashReport } from '../src/service/crashLog';
import { registerPushToken } from '../src/service/Messenger';
import { readNotificationPermission, syncPushStatus, syncPushToken } from '../src/service/Notifications';
import SettingsView from '../src/views/SettingsView';
import { palettes, type ThemePreference } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  Switch: 'Switch',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  ScrollView: 'ScrollView',
  Pressable: 'Pressable',
  Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null),
  Platform: { OS: 'android', Version: 33 },
  ToastAndroid: { show: jest.fn(), SHORT: 0 },
  TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator',
  Animated: { Text: 'Text', Value: jest.fn() },
  Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
  Linking: { openSettings: jest.fn(async () => {}) },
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
    absoluteFillObject: {},
    hairlineWidth: 1,
  },
  useColorScheme: () => 'dark',
  useWindowDimensions: () => ({ width: 320, height: 640, scale: 2, fontScale: 2 }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 24, bottom: 24, left: 0, right: 0 })),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { executionEnvironment: 'standalone', expoConfig: { extra: { pushConfigured: true } } },
  ExecutionEnvironment: { StoreClient: 'storeClient' },
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  AndroidNotificationVisibility: { PRIVATE: 0 },
  setNotificationChannelAsync: jest.fn(async () => {}),
  getPermissionsAsync: jest.fn(async () => ({ granted: false, status: 'undetermined', canAskAgain: true })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false, status: 'denied', canAskAgain: true })),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: 'android', data: 'fcm-token-1' })),
}));
jest.mock('../src/service/Messenger', () => ({
  registerPushToken: jest.fn(async () => {}),
}));
jest.mock('../src/service/api', () => ({
  ...jest.requireActual('../src/service/api'),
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

function contrast(a: string, b: string) {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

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

describe('SettingsView account access', () => {
  beforeEach(() => { jest.clearAllMocks(); });
  afterEach(() => { jest.useRealTimers(); });

  function invitationSettings() {
    const invite = { inviteCode: 'example-invite-code-1234567890_ABCDEFGHIJKLM', expiresAt: Date.now() + 60_000, privateField: 'not-for-display' };
    const actions = {
      onLoad: jest.fn(async (): Promise<typeof invite | null> => null),
      onCreate: jest.fn(async () => invite),
      onCancel: jest.fn(async () => {}),
    };
    const props = {
      account: { userId: 'test-account', username: 'reader' },
      inboxActions: {
        onReadProtection: jest.fn(async () => true),
        onReadRequests: jest.fn<Promise<DeliveryRequest[]>, []>(async () => []),
        onEnableProtection: jest.fn(), onAccept: jest.fn(), onDecline: jest.fn(), onBlock: jest.fn(),
      },
      blockedActions: {
        onReadBlocked: jest.fn<Promise<BlockedContact[]>, []>(async () => []),
        onUnblock: jest.fn<Promise<void>, [string]>(async () => {}),
      },
      lastError: '', onClearError: jest.fn(), onError: jest.fn(), onBack: jest.fn(),
      themePreference: 'dark' as const, onChangeTheme: jest.fn(),
      notifications: { enabled: true, error: '', onEnable: jest.fn() },
      invitationActions: actions, onServerChange: jest.fn(),
    };
    return { invite, actions, props };
  }

  const press = (label: string) => act(async () => { fireEvent.press(screen.getByLabelText(label)); });

  it.each(['android', 'ios', 'web'] as const)('exposes Settings section headings on %s', async platform => {
    const platformMock = jest.replaceProperty(Platform, 'OS', platform);
    try {
      const { props } = invitationSettings();
      render(<SettingsView {...props} screenSecurity={{ enabled: true, busy: false, onChange: jest.fn() }} />);
      await screen.findByText('Reachable');
      const sections = ['Appearance', 'Privacy', 'Server', 'Account', 'Invitations', 'Inbox protection',
        'Blocked contacts', 'Notifications', 'Developer diagnostics'];
      for (const name of sections) {
        const heading = screen.getByRole('header', { name });
        if (platform === 'web') expect(heading.props['aria-level']).toBe(2);
      }
      expect(screen.queryByRole('header', { name: 'Backend base URL' })).toBeNull();
    } finally {
      platformMock.restore();
    }
  });

  it.each(['android', 'web'] as const)('updates existing notification failure feedback on %s', async platform => {
    const platformMock = jest.replaceProperty(Platform, 'OS', platform);
    try {
      const { props } = invitationSettings();
      const onEnable = jest.fn(async () => {});
      const failure = 'Allow notifications for D5 in Android settings and try again.';
      const view = (error: string, enabled = false) => (
        <SettingsView {...props} notifications={{ error, enabled, onEnable }} />
      );
      const { rerender } = render(view(''));
      await screen.findByText('Reachable');
      const expectLive = (feedback: ReturnType<typeof screen.getByText>) => {
        if (platform === 'android') expect(feedback.props.accessibilityLiveRegion).toBe('polite');
        else expect(feedback.props['aria-live']).toBe('polite');
      };

      await press('Enable notifications');
      expect(onEnable).toHaveBeenCalledTimes(1);
      rerender(view(failure));
      const feedback = screen.getByText(failure);
      expectLive(feedback);
      expect(screen.getByLabelText('Enable notifications')).toBeEnabled();

      rerender(view(''));
      expect(screen.queryByText(failure)).toBeNull();
      expect(feedback).toBeOnTheScreen();
      expectLive(feedback);
      await press('Enable notifications');
      rerender(view(failure));
      expect(screen.getByText(failure)).toBe(feedback);
      expect(onEnable).toHaveBeenCalledTimes(2);

      rerender(view('', true));
      expect(screen.queryByText(failure)).toBeNull();
      expect(screen.getByText('Enabled on this device')).toBeTruthy();
    } finally {
      platformMock.restore();
    }
  });

  it('shows blocked status with Open settings, and Retry registration on token failure while preserving privacy copy', async () => {
    const { props } = invitationSettings();
    const onEnable = jest.fn(async () => {});
    const onOpenSettings = jest.fn();

    const { rerender } = render(
      <SettingsView
        {...props}
        notifications={{ enabled: false, error: '', onEnable, permission: 'blocked', onOpenSettings }}
      />,
    );
    await screen.findByText('Reachable');
    expect(screen.getByText('Alerts never show the sender or message text.')).toBeTruthy();
    expect(screen.getByText(/notifications are blocked/i)).toBeTruthy();
    expect(screen.queryByLabelText('Enable notifications')).toBeNull();
    expect(screen.queryByLabelText('Retry registration')).toBeNull();

    await press('Open settings');
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(Linking.openSettings).not.toHaveBeenCalled();

    // Without custom onOpenSettings, Open settings falls back to Linking.openSettings().
    rerender(
      <SettingsView
        {...props}
        notifications={{ enabled: false, error: '', onEnable, permission: 'blocked' }}
      />,
    );
    await press('Open settings');
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);

    // Permission granted but token registration failed -> Retry registration, not Enable notifications.
    const tokenError = 'Could not get a Firebase device token.';
    rerender(
      <SettingsView
        {...props}
        notifications={{ enabled: false, error: tokenError, onEnable, permission: 'enabled' }}
      />,
    );
    expect(screen.getByText('Alerts never show the sender or message text.')).toBeTruthy();
    expect(screen.getByText('Notifications are allowed, but registration failed.')).toBeTruthy();
    expect(screen.getByText(tokenError)).toBeTruthy();
    expect(screen.queryByLabelText('Enable notifications')).toBeNull();
    expect(screen.queryByLabelText('Open settings')).toBeNull();
    await press('Retry registration');
    expect(onEnable).toHaveBeenCalledTimes(1);

    // Permission granted with no error -> Enabled on this device.
    rerender(
      <SettingsView
        {...props}
        notifications={{ enabled: true, error: '', onEnable, permission: 'enabled' }}
      />,
    );
    expect(screen.getByText('Enabled on this device')).toBeTruthy();
    expect(screen.queryByLabelText('Retry registration')).toBeNull();
    expect(screen.queryByLabelText('Enable notifications')).toBeNull();

    // Denied (can ask again) and undetermined -> Enable notifications.
    for (const permission of ['denied', 'undetermined'] as const) {
      rerender(
        <SettingsView
          {...props}
          notifications={{ enabled: false, error: '', onEnable, permission }}
        />,
      );
      expect(screen.getByText('Alerts never show the sender or message text.')).toBeTruthy();
      expect(screen.getByLabelText('Enable notifications')).toBeEnabled();
    }
  });

  it('keeps Retry registration mounted and busy when error clears during retry, never falsely showing Enabled', async () => {
    const { props } = invitationSettings();
    let finishRetry!: () => void;
    let rerenderView!: (error: string, enabled?: boolean) => void;
    const onEnable = jest.fn(() => {
      // Mirrors AppShell: clears pushError as soon as retry starts while syncPushStatus is in flight.
      rerenderView('', false);
      return new Promise<void>(resolve => { finishRetry = resolve; });
    });

    const view = (error: string, enabled = false) => (
      <SettingsView
        {...props}
        notifications={{ enabled, error, onEnable, permission: 'enabled' }}
      />
    );
    const { rerender } = render(view('Relay unreachable', false));
    rerenderView = (error, enabled = false) => rerender(view(error, enabled));
    await screen.findByText('Reachable');

    const retryButton = screen.getByRole('button', { name: 'Retry registration' });
    act(() => { fireEvent.press(retryButton); });

    expect(onEnable).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Enabled on this device')).toBeNull();
    const busyRetry = screen.getByRole('button', { name: 'Retry registration', busy: true });
    expect(busyRetry).toBe(retryButton);
    expect(busyRetry).toBeDisabled();

    // Even after retry settles without setting enabled=true (e.g. failure with empty error), still not Enabled.
    await act(async () => finishRetry());
    expect(screen.queryByText('Enabled on this device')).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry registration', busy: false })).toBeEnabled();

    // Only once enabled=true and error='' does it show Enabled on this device.
    rerender(view('', true));
    expect(screen.getByText('Enabled on this device')).toBeTruthy();
    expect(screen.queryByLabelText('Retry registration')).toBeNull();
  });

  it('keeps the previous inbox mounted and locks decisions until refresh completes', async () => {
    const { props } = invitationSettings();
    const request = { senderId: 's1', username: 'reader', requestId: 'request-1' };
    const onReadRequests = jest.fn(async () => [request]);
    let finish!: () => void;
    render(<SettingsView {...props} inboxActions={{ ...props.inboxActions, onReadRequests }} />);
    const accept = await screen.findByLabelText('Accept request from reader');
    onReadRequests.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
    await press('Refresh requests');
    expect(screen.getByLabelText('Accept request from reader')).toBe(accept);
    expect(accept).toBeDisabled();
    expect(screen.getByText('Inbox protection is on')).toBeTruthy();
    expect(screen.getByLabelText('Refresh requests').props.accessibilityState.busy).toBe(true);
    await press('Refresh requests');
    await press('Accept request from reader');
    expect(onReadRequests).toHaveBeenCalledTimes(2);
    expect(props.inboxActions.onAccept).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.getByText('No pending requests')).toBeTruthy();
    expect(screen.getByLabelText('Refresh requests')).toBeEnabled();
  });

  it('shows pending protection immediately and uses only the confirmed write to update the inbox', async () => {
    const { props } = invitationSettings();
    const { inboxActions } = props;
    inboxActions.onReadProtection.mockResolvedValue(false);
    let finish!: () => void;
    inboxActions.onEnableProtection.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    render(<SettingsView {...props} />);
    await screen.findByText('Inbox protection is off');
    await press('Enable inbox protection');
    expect(screen.getByRole('button', { name: 'Enable inbox protection', busy: true })).toBeDisabled();
    expect(screen.queryByText('Inbox protection is on')).toBeNull();
    expect(screen.getByText('No pending requests')).toBeTruthy();
    await press('Enable inbox protection');
    await act(async () => finish());
    expect(screen.getByText('Inbox protection is on')).toBeTruthy();
    expect(inboxActions.onEnableProtection).toHaveBeenCalledTimes(1);
    expect(inboxActions.onReadProtection).toHaveBeenCalledTimes(1);
    expect(inboxActions.onReadRequests).toHaveBeenCalledTimes(1);
  });

  it('refreshes Blocked contacts after blocking a delivery request and confirms unblock inside Settings', async () => {
    const { props } = invitationSettings();
    const senderId = 'aaaaaaaa-0000-4400-8000-aaaaaaaaaaaa';
    const request = { senderId, username: 'spammer', requestId: 'request-1' };
    const blocked: { senderId: string; username: string }[] = [];
    props.inboxActions.onReadRequests
      .mockResolvedValueOnce([request])
      .mockResolvedValue([]);
    props.inboxActions.onBlock.mockImplementation(async () => {
      blocked.push({ senderId, username: 'spammer' });
    });
    props.blockedActions.onReadBlocked.mockImplementation(async () => [...blocked]);
    props.blockedActions.onUnblock.mockImplementation(async (id: string) => {
      const idx = blocked.findIndex((entry) => entry.senderId === id);
      if (idx >= 0) blocked.splice(idx, 1);
    });

    render(<SettingsView {...props} />);
    await screen.findByText('No blocked contacts');
    expect(screen.getByText('@spammer')).toBeTruthy();

    await press('Block request from spammer');
    expect(props.inboxActions.onBlock).toHaveBeenCalledWith(senderId);
    expect(screen.getByText('1 blocked contact')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unblock @spammer' })).toBeTruthy();

    await press('Unblock @spammer');
    expect(screen.getByRole('header', { name: 'Unblock @spammer?' })).toBeTruthy();
    expect(screen.getByText(/still needs your permission to message a protected inbox/i)).toBeTruthy();
    await press('Unblock');
    expect(props.blockedActions.onUnblock).toHaveBeenCalledWith(senderId);
    expect(screen.getByText('No blocked contacts')).toBeTruthy();
    expect(screen.queryByText('@spammer')).toBeNull();
  });

  it('checks status quietly in the background and joins an in-flight check on demand', async () => {
    jest.useFakeTimers();
    const { props } = invitationSettings();
    render(<SettingsView {...props} />);
    await act(async () => {});
    const lastStatus = screen.getByText('Reachable');
    let finish!: (result: ServerCheck) => void;
    jest.mocked(checkServer).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    act(() => jest.advanceTimersByTime(15_000));
    expect(screen.getByLabelText('Check now')).toBeEnabled();
    await press('Check now');
    expect(screen.getByText('Reachable')).toBe(lastStatus);
    expect(screen.getByLabelText('Check now')).toBeDisabled();
    expect(checkServer).toHaveBeenCalledTimes(2);
    await act(async () => finish({ state: 'Unreachable', checkedAt: Date.now(), durationMs: 1000 }));
    expect(screen.getByText('Unreachable')).toBeTruthy();
    expect(screen.getByLabelText('Check now')).toBeEnabled();
  });

  it('keeps the URL editor and authenticated controls mounted while saving without cascading disabled to unrelated cards', async () => {
    const { actions, props, invite } = invitationSettings();
    actions.onLoad.mockResolvedValue(invite);
    const onActivateAccount = jest.fn();
    const { rerender } = render(
      <SettingsView
        {...props}
        notifications={{ enabled: false, error: '', onEnable: jest.fn() }}
      />,
    );
    const code = await screen.findByText(invite.inviteCode);
    const editor = screen.getByDisplayValue('https://example.com');
    let finish!: (url: string) => void;
    jest.mocked(setApiUrl).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    fireEvent.changeText(editor, 'https://example.test');
    await press('Save');
    expect(screen.getByText(invite.inviteCode)).toBe(code);
    expect(editor.props.editable).toBe(false);
    expect(screen.getByLabelText('Save')).toBeDisabled();
    expect(screen.getByLabelText('Reset')).toBeDisabled();
    // Unrelated cards must stay interactive while Server URL writes.
    expect(screen.getByLabelText('Copy code')).toBeEnabled();
    expect(screen.getByLabelText('Refresh requests')).toBeEnabled();
    expect(screen.getByLabelText('Refresh blocked contacts')).toBeEnabled();
    expect(screen.getByLabelText('Enable notifications')).toBeEnabled();
    expect(screen.queryByText('Server URL saved.')).toBeNull();
    await act(async () => {
      finish('https://example.test');
      rerender(<SettingsView {...props} isRestricted />);
    });
    expect(screen.getByText('Server URL saved.').props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByDisplayValue('https://example.test')).toBe(editor);
    expect(screen.queryByText(invite.inviteCode)).toBeNull();
    expect(screen.queryByRole('header', { name: 'Blocked contacts' })).toBeNull();
    await press('Reset');
    expect(screen.getByDisplayValue('https://example.com')).toBe(editor);
    expect(screen.getByText('Default URL restored.')).toBeTruthy();
    fireEvent.changeText(editor, '');
    expect(screen.queryByText('Default URL restored.')).toBeNull();

    // Activate account also stays enabled during Server URL save.
    let finishActivate!: (url: string) => void;
    jest.mocked(setApiUrl).mockImplementationOnce(() => new Promise(resolve => { finishActivate = resolve; }));
    rerender(<SettingsView {...props} invitationActions={undefined} onActivateAccount={onActivateAccount} />);
    await press('Save');
    expect(screen.getByLabelText('Activate account')).toBeEnabled();
    await act(async () => { finishActivate('https://example.com'); });
  });

  it('places Inbox protection and Blocked contacts near the top right under Appearance and Privacy (Screen security)', async () => {
    const { props } = invitationSettings();
    const { rerender } = render(
      <SettingsView {...props} screenSecurity={{ enabled: true, busy: false, onChange: jest.fn() }} />,
    );
    await screen.findByText('Reachable');

    const headerNames = () => screen.getAllByRole('header')
      .map(node => node.props.children)
      .filter((name): name is string => typeof name === 'string');

    expect(headerNames().slice(0, 6)).toEqual([
      'Settings',
      'Appearance',
      'Privacy',
      'Inbox protection',
      'Blocked contacts',
      'Server',
    ]);

    // Without screenSecurity (e.g. web), Inbox protection and Blocked contacts sit directly under Appearance.
    rerender(<SettingsView {...props} />);
    expect(headerNames().slice(0, 5)).toEqual([
      'Settings',
      'Appearance',
      'Inbox protection',
      'Blocked contacts',
      'Server',
    ]);

    // Without blockedActions, Inbox protection sits directly above Server.
    rerender(<SettingsView {...props} blockedActions={undefined} screenSecurity={{ enabled: true, busy: false, onChange: jest.fn() }} />);
    expect(headerNames().slice(0, 5)).toEqual([
      'Settings',
      'Appearance',
      'Privacy',
      'Inbox protection',
      'Server',
    ]);
  });

  it('leaves URL selection alone inside the editor and releases it on an outside tap even without a soft keyboard', async () => {
    const { props } = invitationSettings();
    const input = { blur: jest.fn(), setSelection: jest.fn() };
    render(<SettingsView {...props} />, { createNodeMock: node => node.type === 'TextInput' ? input : null });
    await screen.findByText('Reachable');
    const editor = screen.getByLabelText('Backend base URL');
    fireEvent(editor, 'selectionChange', { nativeEvent: { selection: { start: 2, end: 9 } } });
    fireEvent(editor, 'touchEnd', { target: input });
    expect(input.blur).not.toHaveBeenCalled();
    expect(input.setSelection).not.toHaveBeenCalled();
    fireEvent(screen.getByText('Appearance'), 'touchEnd', { target: {} });
    expect(input.blur).toHaveBeenCalledTimes(1);
    fireEvent(editor, 'blur');
    expect(input.setSelection).toHaveBeenCalledWith(2, 2);
    expect(setApiUrl).not.toHaveBeenCalled();
  });

  it.each(['Save', 'Reset'])('blurs before %s and theme changes even when activated without touch', async action => {
    const { props } = invitationSettings();
    const input = { blur: jest.fn() };
    const view = (mode: 'light' | 'dark') => (
      <ThemeContext.Provider value={mode}>
        <SettingsView {...props} themePreference={mode} />
      </ThemeContext.Provider>
    );
    const { rerender } = render(view('dark'), { createNodeMock: node => node.type === 'TextInput' ? input : null });
    await screen.findByText('Reachable');
    const editor = screen.getByLabelText('Backend base URL');
    fireEvent.changeText(editor, 'https://example.test');
    await press(action);
    expect(input.blur.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(setApiUrl).mock.invocationCallOrder[0]);
    input.blur.mockClear();
    await act(async () => { fireEvent.press(screen.getByText('Light')); });
    expect(input.blur.mock.invocationCallOrder[0]).toBeLessThan(props.onChangeTheme.mock.invocationCallOrder[0]);
    rerender(view('light'));
    expect(screen.getByLabelText('Backend base URL')).toBe(editor);
  });

  it('shows account and diagnostic values as selectable text without inline copy buttons', async () => {
    const { props } = invitationSettings();
    render(<SettingsView {...props} />);
    await screen.findByText('Reachable');
    for (const [label, value] of [
      ['username', 'reader'], ['server URL', 'https://example.com'], ['app build', '1.0.0 (1) · Development'], ['app ID', 'app.d5.test'],
    ]) {
      expect(screen.getByText(value).props.selectable).toBe(true);
      expect(screen.queryByLabelText(`Copy ${label}`)).toBeNull();
    }
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
    expect(ToastAndroid.show).not.toHaveBeenCalled();
  });

  describe('Screen security', () => {
    const toggle = () => screen.getByRole('switch', { name: 'Screen security' });

    it.each(['light', 'dark'] as const)('draws the switch from theme tokens and keeps it legible in %s mode', async mode => {
      const { props } = invitationSettings();
      const view = (enabled: boolean) => (
        <ThemeContext.Provider value={mode}>
          <SettingsView {...props} screenSecurity={{ enabled, busy: false, onChange: jest.fn() }} />
        </ThemeContext.Provider>
      );
      const { rerender } = render(view(true));
      const verified = await screen.findByText('Verified account');
      const colors = palettes[mode];
      const card = colors.surfaceContainerLow;
      const hitArea = StyleSheet.flatten(toggle().props.style);
      expect(hitArea.minWidth).toBeGreaterThanOrEqual(48);
      expect(hitArea.minHeight).toBeGreaterThanOrEqual(48);
      for (const enabled of [true, false]) {
        rerender(view(enabled));
        const track = StyleSheet.flatten(screen.getByTestId('security-track', { includeHiddenElements: true }).props.style);
        const thumb = StyleSheet.flatten(screen.getByTestId('security-thumb', { includeHiddenElements: true }).props.style);
        expect(track.alignItems).toBe(enabled ? 'flex-end' : 'flex-start');
        expect(track.backgroundColor).toBe(enabled ? colors.primaryDim : colors.surfaceContainerHigh);
        expect(track.borderColor).toBe(enabled ? colors.primaryDim : colors.outline);
        expect(thumb.backgroundColor).toBe(enabled ? colors.onAction : colors.onSurfaceVariant);
        const inset = track.padding + track.borderWidth;
        expect(thumb.height + 2 * inset).toBeLessThanOrEqual(track.height);
        expect(thumb.width + 2 * inset).toBeLessThan(track.width);
        expect(contrast(track.borderColor, card)).toBeGreaterThanOrEqual(3);
        expect(contrast(thumb.backgroundColor, track.backgroundColor)).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(StyleSheet.flatten(verified.props.style).color, card)).toBeGreaterThanOrEqual(4.5);
    });

    it('omits the Privacy section when screen security is unavailable', async () => {
      const { props } = invitationSettings();
      render(<SettingsView {...props} />);
      await screen.findByLabelText('Create invite code');
      expect(screen.queryByText('Privacy')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Screen security' })).toBeNull();
    });

    it('uses the device setting signed in and out, without enabling notifications', async () => {
      const { props } = invitationSettings();
      const onChange = jest.fn(async (_enabled: boolean) => {});
      const setting = { enabled: true, busy: false, onChange };
      const notifications = { ...props.notifications, enabled: false };
      const { rerender } = render(<SettingsView {...props} notifications={notifications} screenSecurity={setting} />);
      await screen.findByLabelText('Create invite code');
      expect(screen.getByText('Privacy')).toBeTruthy();
      expect(screen.getByText(/screenshots, screen recordings and app-switcher previews/)).toBeTruthy();
      expect(screen.getByText(/invite codes, device transfer, identity verification and chats stay protected/)).toBeTruthy();
      expect(toggle()).toBeChecked();
      await act(async () => { fireEvent(toggle(), 'valueChange', false); });
      expect(onChange).toHaveBeenCalledWith(false);
      expect(toggle()).toBeChecked();

      rerender(<SettingsView {...props} account={null} screenSecurity={{ ...setting, enabled: false }} />);
      expect(toggle()).not.toBeChecked();
      await act(async () => { fireEvent(toggle(), 'valueChange', true); });
      expect(onChange.mock.calls).toEqual([[false], [true]]);
      expect(notifications.onEnable).not.toHaveBeenCalled();
    });

    it('updates optimistically without busy-disabling, deduplicates same-tick value, and rolls back on failure without exposing details', async () => {
      const { props } = invitationSettings();
      let rejectSave!: (reason: Error) => void;
      const onChange = jest.fn(async (_enabled: boolean) => {})
        .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSave = reject; }));
      const view = (busy: boolean) => <SettingsView {...props} account={null} screenSecurity={{ enabled: false, busy, onChange }} />;
      const { rerender } = render(view(true));
      await act(async () => {});
      // Fast local switch must never disable or show Saving… even when background persistence reports busy.
      expect(toggle()).toBeEnabled();
      expect(screen.queryByText(/Saving/)).toBeNull();

      rerender(view(false));
      act(() => {
        fireEvent(toggle(), 'valueChange', true);
        fireEvent(toggle(), 'valueChange', true);
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(toggle()).toBeChecked();
      expect(toggle()).toBeEnabled();
      expect(screen.queryByText(/Saving/)).toBeNull();

      await act(async () => rejectSave(new Error('not-for-display')));
      expect(screen.getByRole('alert')).toHaveTextContent('Could not save screen security. Try again.');
      expect(screen.queryByText(/not-for-display/)).toBeNull();
      expect(props.onError).not.toHaveBeenCalled();
      expect(toggle()).not.toBeChecked();
      expect(toggle()).toBeEnabled();

      await act(async () => { fireEvent(toggle(), 'valueChange', true); });
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('mentions app-switcher previews in hint, account settings in explanation, and keeps a polite live status mounted without Saving…', async () => {
      const { props } = invitationSettings();
      let resolveSave!: () => void;
      let rejectSave!: (err: Error) => void;
      const onChange = jest.fn<Promise<void>, [boolean]>()
        .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectSave = reject; }))
        .mockImplementationOnce(() => new Promise<void>(resolve => { resolveSave = resolve; }));

      render(<SettingsView {...props} screenSecurity={{ enabled: false, busy: false, onChange }} />);
      await screen.findByText('Reachable');

      expect(toggle().props.accessibilityHint).toMatch(/app-switcher previews/i);
      expect(screen.getByText(/account settings/i)).toBeTruthy();

      // Always-mounted polite status region stays silent during save and only announces failures.
      const statusBefore = screen.getByTestId('screen-security-status');
      expect(statusBefore.props.accessibilityLiveRegion).toBe('polite');
      expect(statusBefore).toHaveTextContent('');

      act(() => { fireEvent(toggle(), 'valueChange', true); });
      expect(toggle()).toBeChecked();
      expect(screen.queryByText(/Saving/)).toBeNull();
      expect(statusBefore).toHaveTextContent('');

      await act(async () => { rejectSave(new Error('disk')); });
      expect(toggle()).not.toBeChecked();
      expect(screen.getByText('Could not save screen security. Try again.')).toBe(statusBefore);
      expect(statusBefore.props.accessibilityRole).toBe('alert');

      act(() => { fireEvent(toggle(), 'valueChange', true); });
      expect(toggle()).toBeChecked();
      expect(screen.queryByText(/Saving/)).toBeNull();
      expect(statusBefore).toHaveTextContent('');
      expect(statusBefore.props.accessibilityRole).toBeUndefined();

      await act(async () => { resolveSave(); });
      expect(screen.getByTestId('screen-security-status')).toBe(statusBefore);
      expect(statusBefore).toHaveTextContent('');
    });
  });

  describe('Invitations', () => {
    it('exposes only the full code, on explicit copy or share, and removes it after cancellation', async () => {
      const { invite, actions, props } = invitationSettings();
      render(<SettingsView {...props} />);
      await screen.findByLabelText('Create invite code');
      expect(screen.getByText('Verified account')).toBeTruthy();
      expect(actions.onCreate).not.toHaveBeenCalled();
      await press('Create invite code');
      const code = screen.getByText(invite.inviteCode);
      expect(code.props.selectable).toBe(false);
      expect(code.props.numberOfLines).toBeUndefined();
      expect(screen.getByText(`Expires ${new Date(invite.expiresAt).toLocaleString()}`)).toBeTruthy();
      expect(screen.queryByText(invite.privateField)).toBeNull();
      expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
      expect(Share.share).not.toHaveBeenCalled();

      await press('Copy code');
      expect(jest.mocked(Clipboard.setStringAsync).mock.calls).toEqual([[invite.inviteCode]]);
      expect(screen.getByText('Code copied.').props.accessibilityLiveRegion).toBe('polite');
      expect(Share.share).not.toHaveBeenCalled();
      await press('Share code');
      expect(jest.mocked(Share.share).mock.calls).toEqual([[{ message: invite.inviteCode }]]);

      await press('Cancel invitation');
      expect(actions.onCancel).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(invite.inviteCode)).toBeNull();
      expect(screen.queryByLabelText('Copy code')).toBeNull();
      expect(screen.getByLabelText('Create invite code')).toBeTruthy();
    });

    it('requires confirmation before replacing a loaded code and keeps it on a rate limit', async () => {
      const { invite, actions, props } = invitationSettings();
      actions.onLoad.mockResolvedValue(invite);
      actions.onCreate.mockRejectedValueOnce(new ApiError(429, 'not-for-display', { code: 'INVITE_RATE_LIMITED' }))
        .mockResolvedValueOnce({ ...invite, inviteCode: 'new-example-code' });
      render(<SettingsView {...props} />);
      await screen.findByText(invite.inviteCode);
      await press('Create another');
      expect(screen.getByText(/current code will stay valid.*only cancel the most recent invitation/)).toBeTruthy();
      await press('Keep current code');
      expect(actions.onCreate).not.toHaveBeenCalled();
      await press('Create another');
      await press('Create new code');
      expect(screen.getByText(/limit reached/i)).toBeTruthy();
      expect(screen.queryByText(/not-for-display/)).toBeNull();
      expect(screen.getByText(invite.inviteCode)).toBeTruthy();
      await press('Create another');
      await press('Create new code');
      expect(actions.onCancel).not.toHaveBeenCalled();
      expect(screen.getByText('new-example-code')).toBeTruthy();
      expect(screen.queryByText(invite.inviteCode)).toBeNull();
      expect(props.onError).not.toHaveBeenCalled();
    });

    it('retries a failed load before allowing changes and keeps failure details out of the UI and diagnostics', async () => {
      const { invite, actions, props } = invitationSettings();
      const failure = new Error('not-for-display');
      actions.onLoad.mockRejectedValueOnce(failure).mockResolvedValueOnce(invite);
      actions.onCancel.mockRejectedValueOnce(failure);
      jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false).mockRejectedValueOnce(failure);
      jest.mocked(Share.share).mockRejectedValueOnce(failure);
      render(<SettingsView {...props} />);
      await screen.findByLabelText('Retry');
      expect(screen.queryByLabelText('Create invite code')).toBeNull();
      await press('Retry');
      for (const action of ['Copy code', 'Copy code', 'Share code', 'Cancel invitation']) {
        await press(action);
        expect(screen.getByText(new RegExp(`Could not ${action.split(' ')[0]}`, 'i')).props.accessibilityLiveRegion).toBe('polite');
        expect(screen.queryByText(/not-for-display/)).toBeNull();
      }
      expect(screen.getByText(invite.inviteCode)).toBeTruthy();
      expect(props.onError).not.toHaveBeenCalled();
    });

    it.each(['timer', 'late press'])('removes expired codes and blocks stale actions on %s', async mode => {
      jest.useFakeTimers();
      const { invite, actions, props } = invitationSettings();
      actions.onLoad.mockResolvedValue({ ...invite, expiresAt: Date.now() + 500 });
      render(<SettingsView {...props} />);
      await act(async () => {});
      expect(screen.getByText(invite.inviteCode)).toBeTruthy();
      if (mode === 'timer') {
        act(() => { jest.advanceTimersByTime(500); });
      } else {
        jest.setSystemTime(Date.now() + 500);
        await press('Share code');
      }
      expect(screen.queryByText(invite.inviteCode)).toBeNull();
      expect(screen.queryByLabelText('Copy code')).toBeNull();
      expect(screen.queryByLabelText('Cancel invitation')).toBeNull();
      expect(Share.share).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Create invite code')).toBeTruthy();
    });

    it('blocks duplicate creates and ignores a late code after an account switch', async () => {
      const { invite, actions, props } = invitationSettings();
      let finish!: () => void;
      actions.onCreate.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(invite); }));
      const { rerender } = render(<SettingsView {...props} />);
      await screen.findByLabelText('Create invite code');
      await press('Create invite code');
      await press('Create invite code');
      expect(actions.onCreate).toHaveBeenCalledTimes(1);
      rerender(<SettingsView {...props} account={{ userId: 'another-test-account', username: 'writer' }} />);
      await act(async () => finish());
      expect(screen.queryByText(invite.inviteCode)).toBeNull();
      expect(screen.getByLabelText('Create invite code')).toBeEnabled();
    });
  });

  it('hides authenticated controls for restricted accounts and offers activation during grace', async () => {
    const { actions, props } = invitationSettings();
    const onActivateAccount = jest.fn();
    const { rerender } = render(<SettingsView {...props} isRestricted />);
    await act(async () => {});
    expect(screen.getByText('reader')).toBeTruthy();
    expect(screen.queryByText('Inbox protection')).toBeNull();
    expect(screen.queryByText('Notifications')).toBeNull();
    expect(screen.queryByText('Invite someone')).toBeNull();
    expect(props.inboxActions.onReadProtection).not.toHaveBeenCalled();

    rerender(<SettingsView {...props} invitationActions={undefined} onActivateAccount={onActivateAccount} />);
    await press('Activate account');
    expect(onActivateAccount).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Inbox protection')).toBeTruthy();
    expect(screen.getByText('Notifications')).toBeTruthy();
    expect(screen.queryByText('Verified account')).toBeNull();
    rerender(<SettingsView {...props} account={null} />);
    expect(screen.queryByText('Notifications')).toBeNull();
    expect(actions.onLoad).not.toHaveBeenCalled();
  });

  it('refreshes access only when save or reset successfully changes the server', async () => {
    const { props } = invitationSettings();
    render(<SettingsView {...props} isRestricted />);
    await act(async () => {});
    const pressServer = (label: string) => act(async () => { fireEvent.press(screen.getByText(label)); });
    fireEvent.changeText(screen.getByDisplayValue('https://example.com'), 'https://example.test');
    jest.mocked(setApiUrl).mockRejectedValueOnce(new Error('Unavailable'));
    await pressServer('Save');
    expect(props.onServerChange).not.toHaveBeenCalled();
    await pressServer('Save');
    expect(props.onServerChange).toHaveBeenCalledTimes(1);
    await pressServer('Reset');
    await pressServer('Reset');
    expect(props.onServerChange).toHaveBeenCalledTimes(2);
  });

  it('renders the Issue #73 verbose delivery labels switch off by default, updates optimistically without busy-disabling, and rolls back on failure', async () => {
    const { props } = invitationSettings();
    let finishSave!: () => void;
    const onChangeVerboseDeliveryLabels = jest.fn<Promise<void>, [boolean]>()
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishSave = resolve; }))
      .mockRejectedValueOnce(new Error('Storage full'));

    const { rerender } = render(
      <SettingsView {...props} onChangeVerboseDeliveryLabels={onChangeVerboseDeliveryLabels} />,
    );
    await screen.findByText('Reachable');

    const toggle = () => screen.getByRole('switch', { name: 'Show verbose delivery status labels' });
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toBeEnabled();
    expect(screen.getByText('Show verbose delivery status labels')).toBeTruthy();

    act(() => { fireEvent(toggle(), 'valueChange', true); });
    expect(onChangeVerboseDeliveryLabels).toHaveBeenCalledWith(true);
    expect(toggle()).toBeChecked();
    expect(toggle()).toBeEnabled();
    expect(toggle().props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(screen.queryByText(/Saving/)).toBeNull();

    await act(async () => finishSave());
    rerender(
      <SettingsView
        {...props}
        verboseDeliveryLabels
        onChangeVerboseDeliveryLabels={onChangeVerboseDeliveryLabels}
      />,
    );
    expect(toggle()).toBeChecked();
    expect(toggle()).toBeEnabled();

    await act(async () => { fireEvent(toggle(), 'valueChange', false); });
    expect(onChangeVerboseDeliveryLabels).toHaveBeenLastCalledWith(false);
    expect(props.onError).toHaveBeenCalledWith('Save diagnostics setting', expect.any(Error));
    expect(toggle()).toBeChecked();
    expect(toggle()).toBeEnabled();
  });

  it('disables verbose delivery switch without onChange and shows silent optimistic toggle with inline alert rollback on save rejection', async () => {
    const { props } = invitationSettings();
    let rejectSave!: (err: Error) => void;
    let resolveRetry!: () => void;
    const onChangeVerboseDeliveryLabels = jest.fn<Promise<void>, [boolean]>()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectSave = reject; }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { resolveRetry = resolve; }));

    const { rerender } = render(<SettingsView {...props} />);
    await screen.findByText('Reachable');
    const toggle = () => screen.getByRole('switch', { name: 'Show verbose delivery status labels' });
    expect(toggle()).toBeDisabled();
    expect(toggle().props.accessibilityState).toEqual({ checked: false, disabled: true });

    rerender(<SettingsView {...props} onChangeVerboseDeliveryLabels={onChangeVerboseDeliveryLabels} />);
    expect(toggle()).toBeEnabled();

    const statusBefore = screen.getByTestId('verbose-delivery-status');
    expect(statusBefore.props.accessibilityLiveRegion).toBe('polite');
    expect(statusBefore).toHaveTextContent('');
    expect(statusBefore.props.accessibilityRole).toBeUndefined();

    act(() => { fireEvent(toggle(), 'valueChange', true); });
    expect(toggle()).toBeChecked();
    expect(screen.queryByText(/Saving/)).toBeNull();
    expect(statusBefore).toHaveTextContent('');
    expect(statusBefore.props.accessibilityRole).toBeUndefined();

    await act(async () => { rejectSave(new Error('Storage full')); });
    expect(toggle()).not.toBeChecked();
    expect(screen.getByText('Could not save diagnostics setting.')).toBe(statusBefore);
    expect(screen.getByRole('alert')).toBe(statusBefore);
    expect(props.onError).toHaveBeenCalledWith('Save diagnostics setting', expect.any(Error));
    expect(toggle()).toBeEnabled();

    act(() => { fireEvent(toggle(), 'valueChange', true); });
    expect(toggle()).toBeChecked();
    expect(screen.queryByText(/Saving/)).toBeNull();
    expect(statusBefore).toHaveTextContent('');
    expect(statusBefore.props.accessibilityRole).toBeUndefined();

    await act(async () => { resolveRetry(); });
    expect(screen.getByTestId('verbose-delivery-status')).toBe(statusBefore);
    expect(statusBefore).toHaveTextContent('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('uses distinct Clear labels in diagnostics and shows visible feedback if clearing crash report fails', async () => {
    const { props } = invitationSettings();
    jest.mocked(loadCrashReport).mockResolvedValueOnce('Fatal uncaught error: 1');
    jest.mocked(clearCrashReport)
      .mockRejectedValueOnce(new Error('Permission denied'))
      .mockResolvedValueOnce(undefined);

    render(<SettingsView {...props} lastError={'Send message\nError: Offline'} />);
    await screen.findByText('Clear crash report');

    expect(screen.getByText('Clear error')).toBeTruthy();
    expect(screen.getByText('Clear crash report')).toBeTruthy();
    expect(screen.queryByText('Clear')).toBeNull();

    await press('Clear error');
    expect(props.onClearError).toHaveBeenCalledTimes(1);

    await press('Clear crash report');
    expect(props.onError).toHaveBeenCalledWith('Clear crash report', expect.any(Error));
    expect(screen.getByRole('alert')).toHaveTextContent(/Could not clear crash report/i);
    expect(screen.getByText('Clear crash report')).toBeTruthy();

    await press('Clear crash report');
    expect(screen.queryByText('Clear crash report')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('omits focusable, accessible, and accessibilityRole on RN Web Switches, never dims during fast local saves, and dims only semantically disabled switchFace', async () => {
    const platformMock = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      const { props } = invitationSettings();
      let resolveSec!: () => void;
      let resolveVerbose!: () => void;
      const onChangeSec = jest.fn(() => new Promise<void>(resolve => { resolveSec = resolve; }));
      const onChangeVerbose = jest.fn(() => new Promise<void>(resolve => { resolveVerbose = resolve; }));

      const { rerender } = render(
        <SettingsView
          {...props}
          screenSecurity={{ enabled: false, busy: false, onChange: onChangeSec }}
          onChangeVerboseDeliveryLabels={onChangeVerbose}
        />,
      );
      await screen.findByText('Reachable');

      const switches = screen.UNSAFE_getAllByType(Switch);
      expect(switches).toHaveLength(2);
      for (const sw of switches) {
        expect(sw.props.focusable).toBeUndefined();
        expect(sw.props.accessible).toBeUndefined();
        expect(sw.props.accessibilityRole).toBeUndefined();
        expect(sw.props.accessibilityLabel).toBeTruthy();
        expect(sw.props.accessibilityState).toBeDefined();
        expect(sw.props['aria-busy']).toBeUndefined();
      }

      // Trigger saving on both switches: neither sets aria-busy nor dims switchFace.
      act(() => {
        fireEvent(switches[0], 'valueChange', true);
        fireEvent(switches[1], 'valueChange', true);
      });
      const activeSwitches = screen.UNSAFE_getAllByType(Switch);
      for (const sw of activeSwitches) {
        expect(sw.props.value).toBe(true);
        expect(sw.props['aria-busy']).toBeUndefined();
        const face = sw.parent?.children[1];
        const faceStyle = StyleSheet.flatten((face as { props: { style: ViewStyle } }).props.style);
        expect(faceStyle.opacity).toBeUndefined();
      }

      await act(async () => {
        resolveSec();
        resolveVerbose();
      });

      // Semantically disabled verbose switch (no onChange) dims switchFace, while screenSecurity busy stays undimmed.
      rerender(
        <SettingsView
          {...props}
          screenSecurity={{ enabled: false, busy: true, onChange: onChangeSec }}
        />,
      );
      const rerendered = screen.UNSAFE_getAllByType(Switch);
      const secFaceStyle = StyleSheet.flatten((rerendered[0].parent?.children[1] as { props: { style: ViewStyle } }).props.style);
      const verboseFaceStyle = StyleSheet.flatten((rerendered[1].parent?.children[1] as { props: { style: ViewStyle } }).props.style);
      expect(secFaceStyle.opacity).toBeUndefined();
      expect(verboseFaceStyle.opacity).toBe(0.5);
    } finally {
      platformMock.restore();
    }
  });

  it('uses an accessible Pressable custom switch on iOS without mounting native Switch', async () => {
    const platformMock = jest.replaceProperty(Platform, 'OS', 'ios');
    try {
      const { props } = invitationSettings();
      const onChangeSec = jest.fn(async (_enabled: boolean) => {});
      const onChangeVerbose = jest.fn(async (_enabled: boolean) => {});

      const { rerender } = render(
        <SettingsView
          {...props}
          screenSecurity={{ enabled: true, busy: false, onChange: onChangeSec }}
          onChangeVerboseDeliveryLabels={onChangeVerbose}
        />,
      );
      await screen.findByText('Reachable');

      expect(screen.UNSAFE_queryAllByType(Switch)).toHaveLength(0);

      const secToggle = () => screen.getByRole('switch', { name: 'Screen security' });
      const verboseToggle = () => screen.getByRole('switch', { name: 'Show verbose delivery status labels' });

      for (const sw of [secToggle(), verboseToggle()]) {
        const hitArea = StyleSheet.flatten(sw.props.style);
        expect(hitArea.minWidth).toBeGreaterThanOrEqual(48);
        expect(hitArea.minHeight).toBeGreaterThanOrEqual(48);
        expect(hitArea.overflow).toBe('hidden');
      }

      expect(verboseToggle()).not.toBeChecked();
      act(() => {
        fireEvent.press(verboseToggle());
      });
      expect(verboseToggle()).toBeChecked();
      expect(onChangeVerbose).toHaveBeenNthCalledWith(1, true);

      await act(async () => {
        fireEvent.press(verboseToggle());
      });
      expect(verboseToggle()).not.toBeChecked();
      expect(onChangeVerbose).toHaveBeenNthCalledWith(2, false);

      await act(async () => {
        fireEvent.press(secToggle());
      });
      expect(onChangeSec).toHaveBeenCalledWith(false);

      rerender(
        <SettingsView
          {...props}
          screenSecurity={{ enabled: false, busy: false, onChange: onChangeSec }}
        />,
      );
      expect(verboseToggle()).toBeDisabled();
      const faceStyle = StyleSheet.flatten(
        (verboseToggle().children[0] as { props: { style: ViewStyle } }).props.style,
      );
      expect(faceStyle.opacity).toBe(0.5);
    } finally {
      platformMock.restore();
    }
  });

  it('prevents same-tick rapid double-taps on enableNotifications and clearCrash, deduplicates same-option theme tap, and allows instant theme switching', async () => {
    const { props } = invitationSettings();
    let resolveEnable!: () => void;
    let resolveLight!: () => void;
    let resolveSystem!: () => void;
    let resolveCrash!: () => void;
    const onEnable = jest.fn(() => new Promise<void>(resolve => { resolveEnable = resolve; }));
    const onChangeTheme = jest.fn<Promise<void>, [ThemePreference]>()
      .mockImplementationOnce(() => new Promise<void>(resolve => { resolveLight = resolve; }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { resolveSystem = resolve; }));
    jest.mocked(loadCrashReport).mockResolvedValueOnce('Fatal uncaught error: 1');
    jest.mocked(clearCrashReport).mockImplementationOnce(() => new Promise<void>(resolve => { resolveCrash = resolve; }));

    render(
      <SettingsView
        {...props}
        notifications={{ enabled: false, error: '', onEnable }}
        onChangeTheme={onChangeTheme}
      />,
    );
    await screen.findByText('Clear crash report');

    const notifBtn = screen.getByLabelText('Enable notifications');
    const lightBtn = screen.getByText('Light');
    const systemBtn = screen.getByText('System');
    const crashBtn = screen.getByLabelText('Clear crash report');

    act(() => {
      fireEvent.press(notifBtn);
      fireEvent.press(notifBtn);
      fireEvent.press(lightBtn);
      fireEvent.press(lightBtn);
      fireEvent.press(systemBtn);
      fireEvent.press(crashBtn);
      fireEvent.press(crashBtn);
    });

    expect(onEnable).toHaveBeenCalledTimes(1);
    expect(onChangeTheme.mock.calls).toEqual([['light'], ['system']]);
    expect(clearCrashReport).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveEnable();
      resolveLight();
      resolveSystem();
      resolveCrash();
    });
  });

  it.each([
    ['ios', 'padding'],
    ['android', undefined],
  ] as const)('wraps SettingsView in KeyboardAvoidingView on %s and applies horizontal safe-area insets', async (os, expectedBehavior) => {
    const platformMock = jest.replaceProperty(Platform, 'OS', os);
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, bottom: 24, left: 16, right: 20 });
    try {
      const { props } = invitationSettings();
      render(<SettingsView {...props} />);
      await screen.findByText('Reachable');

      const kav = screen.UNSAFE_getByType(KeyboardAvoidingView);
      expect(kav.props.behavior).toBe(expectedBehavior);
      const kavStyle = StyleSheet.flatten(kav.props.style);
      expect(kavStyle.paddingLeft).toBe(16);
      expect(kavStyle.paddingRight).toBe(20);
    } finally {
      jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, bottom: 24, left: 0, right: 0 });
      platformMock.restore();
    }
  });

  it('aligns VerboseDeliveryCard typography with ScreenSecurityCard, collapses idle switch status height, and shows inline theme error instead of Alert.alert', async () => {
    const { props } = invitationSettings();
    const onChangeTheme = jest.fn<Promise<void>, [ThemePreference]>()
      .mockRejectedValueOnce(new Error('Disk full'))
      .mockResolvedValueOnce(undefined);

    render(
      <SettingsView
        {...props}
        screenSecurity={{ enabled: true, busy: false, onChange: jest.fn() }}
        onChangeVerboseDeliveryLabels={jest.fn()}
        onChangeTheme={onChangeTheme}
      />,
    );
    await screen.findByText('Reachable');

    // Consistent label typography and card gap between ScreenSecurityCard and VerboseDeliveryCard.
    const secLabel = StyleSheet.flatten(screen.getByText('Screen security').props.style);
    const verboseLabel = StyleSheet.flatten(screen.getByText('Show verbose delivery status labels').props.style);
    expect(verboseLabel.fontSize).toBe(secLabel.fontSize);
    expect(verboseLabel.fontFamily).toBe(secLabel.fontFamily);

    const secCard = StyleSheet.flatten(screen.getByTestId('screen-security-status').parent?.props.style);
    const verboseCard = StyleSheet.flatten(screen.getByTestId('verbose-delivery-status').parent?.props.style);
    expect(verboseCard.gap).toBe(secCard.gap);
    expect(verboseCard.gap).toBe(8);

    // Idle switch status rows collapse without reserving 20px dead height since Saving… is gone.
    expect(StyleSheet.flatten(screen.getByTestId('screen-security-status').props.style).height).toBe(0);
    expect(StyleSheet.flatten(screen.getByTestId('verbose-delivery-status').props.style).height).toBe(0);

    // Theme save rejection shows inline alert feedback instead of Web-no-op Alert.alert.
    await act(async () => { fireEvent.press(screen.getByText('Light')); });
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(props.onError).toHaveBeenCalledWith('Save appearance', expect.any(Error));
    const themeAlert = screen.getByRole('alert');
    expect(themeAlert).toHaveTextContent(/Could not save appearance/i);
    expect(themeAlert.props.accessibilityLiveRegion).toBe('polite');

    // Subsequent successful theme save clears the inline alert.
    await act(async () => { fireEvent.press(screen.getByText('Light')); });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('hides the decorative Verified account shield icon from accessibility', async () => {
    const { props } = invitationSettings();
    render(<SettingsView {...props} />);
    await screen.findByText('Verified account');

    const shield = screen.UNSAFE_getAllByType(Ionicons).find(n => n.props.name === 'shield-checkmark-outline');
    expect(shield).toBeDefined();
    expect(shield?.props.accessible).toBe(false);
    expect(shield?.props.accessibilityElementsHidden).toBe(true);
    expect(shield?.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(shield?.props['aria-hidden']).toBe(true);
    expect(shield?.parent?.parent?.props['aria-hidden']).toBe(true);
    expect(shield?.parent?.parent?.props.accessibilityElementsHidden).toBe(true);
    expect(shield?.parent?.parent?.props.importantForAccessibility).toBe('no-hide-descendants');
  });
});

describe('SettingsView Appearance Color mode buttons', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('wraps Color mode radios in a labeled radiogroup, updates optimistically without busy-disabling, and rolls back only on latest failure', async () => {
    let rejectLight!: (err: Error) => void;
    let resolveSystem!: () => void;
    let rejectRetry!: (err: Error) => void;
    const onChangeTheme = jest.fn<Promise<void>, [ThemePreference]>()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectLight = reject; }))
      .mockImplementationOnce(() => new Promise<void>(resolve => { resolveSystem = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectRetry = reject; }));
    const onError = jest.fn();

    render(
      <ThemeContext.Provider value="dark">
        <SettingsView
          account={null}
          inboxActions={{ onReadProtection: jest.fn(), onEnableProtection: jest.fn(), onReadRequests: jest.fn(),
            onAccept: jest.fn(), onDecline: jest.fn(), onBlock: jest.fn() }}
          lastError=""
          onClearError={() => {}}
          onError={onError}
          themePreference="dark"
          onChangeTheme={onChangeTheme}
          onBack={() => {}}
        />
      </ThemeContext.Provider>,
    );
    await screen.findByText('Reachable');

    const group = screen.getByLabelText('Color mode');
    expect(group.props.accessibilityRole).toBe('radiogroup');

    const radios = () => screen.UNSAFE_getAllByProps({ accessibilityRole: 'radio' });
    for (const radio of radios()) {
      expect(radio.props.disabled).toBeUndefined();
      expect(radio.props['aria-busy']).toBeUndefined();
    }

    // Immediate optimistic selection without disabling any radio.
    act(() => { fireEvent.press(screen.getByText('Light')); });
    expect(onChangeTheme).toHaveBeenCalledWith('light');
    for (const [index, option] of THEME_OPTIONS.entries()) {
      expect(radios()[index].props.accessibilityState).toEqual({
        checked: option === 'light',
      });
      expect(radios()[index].props.disabled).toBeUndefined();
    }

    // Switching to System while Light is still pending stays interruptible; superseded Light failure must not clobber System.
    act(() => { fireEvent.press(screen.getByText('System')); });
    expect(onChangeTheme).toHaveBeenLastCalledWith('system');
    expect(radios()[0].props.accessibilityState).toEqual({ checked: true });

    await act(async () => rejectLight(new Error('stale failure')));
    expect(radios()[0].props.accessibilityState).toEqual({ checked: true });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onError).not.toHaveBeenCalled();

    await act(async () => resolveSystem());

    // Failure on the latest tap rolls back to confirmed themePreference ('dark') and surfaces an inline alert.
    act(() => { fireEvent.press(screen.getByText('Light')); });
    expect(radios()[1].props.accessibilityState).toEqual({ checked: true });
    await act(async () => rejectRetry(new Error('Disk full')));
    expect(radios()[2].props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByRole('alert')).toHaveTextContent(/Could not save appearance/i);
    expect(onError).toHaveBeenCalledWith('Save appearance', expect.any(Error));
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
        expect(button.props['aria-checked']).toBe(option === activeOption);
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

describe('Notifications permission lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(ExpoNotifications.getDevicePushTokenAsync).mockResolvedValue({ type: 'android', data: 'fcm-token-1' } as never);
    jest.mocked(registerPushToken).mockResolvedValue(undefined);
  });

  it.each([
    [{ granted: true, status: 'granted', canAskAgain: true }, 'enabled'],
    [{ granted: false, status: 'denied', canAskAgain: false }, 'blocked'],
    [{ granted: false, status: 'denied', canAskAgain: true }, 'denied'],
    [{ granted: false, status: 'denied' }, 'denied'],
    [{ granted: false, status: 'undetermined', canAskAgain: true }, 'undetermined'],
  ] as const)('classifies getPermissionsAsync(%j) as %s', async (response, expected) => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce(response as never);
    await expect(readNotificationPermission()).resolves.toBe(expected);
  });

  it('returns undetermined from readNotificationPermission without requiring expo-notifications when push is unavailable', async () => {
    const platformMock = jest.replaceProperty(Platform, 'OS', 'web');
    const origExpoNotifications = jest.requireMock('expo-notifications');
    try {
      await jest.isolateModulesAsync(async () => {
        jest.doMock('expo-notifications', () => {
          throw new Error('expo-notifications must not be loaded when pushAvailable is false');
        });
        const mod = require('../src/service/Notifications') as typeof import('../src/service/Notifications');
        expect(mod.pushAvailable).toBe(false);
        await expect(mod.readNotificationPermission()).resolves.toBe('undetermined');
      });
      expect(ExpoNotifications.getPermissionsAsync).not.toHaveBeenCalled();
    } finally {
      jest.doMock('expo-notifications', () => origExpoNotifications);
      platformMock.restore();
    }
  });

  it('never silently re-prompts when permission is blocked', async () => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: false, status: 'denied', canAskAgain: false,
    } as never);
    const result = await syncPushStatus(true);
    expect(result).toEqual({ permission: 'blocked', registered: false });
    expect(ExpoNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(ExpoNotifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
    expect(registerPushToken).not.toHaveBeenCalled();
  });

  it('prompts when allowed and reports blocked if user permanently denies', async () => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: false, status: 'undetermined', canAskAgain: true,
    } as never);
    jest.mocked(ExpoNotifications.requestPermissionsAsync).mockResolvedValueOnce({
      granted: false, status: 'denied', canAskAgain: false,
    } as never);

    const result = await syncPushStatus(true);
    expect(ExpoNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ permission: 'blocked', registered: false });
    expect(registerPushToken).not.toHaveBeenCalled();
  });

  it('does not prompt when prompt is false and reports denied state', async () => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: false, status: 'denied', canAskAgain: true,
    } as never);

    const result = await syncPushStatus(false);
    expect(ExpoNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(result).toEqual({ permission: 'denied', registered: false });
  });

  it('separates token registration failure from permission denial and preserves cause and non-empty fallback error', async () => {
    const relayError = new Error('Relay unreachable');
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);
    jest.mocked(registerPushToken).mockRejectedValueOnce(relayError);

    const result = await syncPushStatus(false);
    expect(result).toEqual({
      permission: 'enabled',
      registered: false,
      error: 'Relay unreachable',
      cause: relayError,
    });

    const emptyError = new Error('');
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);
    jest.mocked(registerPushToken).mockRejectedValueOnce(emptyError);

    const fallback = await syncPushStatus(false);
    expect(fallback).toEqual({
      permission: 'enabled',
      registered: false,
      error: 'Could not register notifications.',
      cause: emptyError,
    });

    const unauthorized = new ApiError(401, '');
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);
    jest.mocked(registerPushToken).mockRejectedValueOnce(unauthorized);

    const authFailure = await syncPushStatus(false);
    expect(authFailure).toEqual({
      permission: 'enabled',
      registered: false,
      error: 'Could not register notifications.',
      cause: unauthorized,
    });
  });

  it('registers token and returns enabled + registered when granted', async () => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);

    const result = await syncPushStatus(false);
    expect(registerPushToken).toHaveBeenCalledWith('fcm-token-1');
    expect(result).toEqual({ permission: 'enabled', registered: true });
  });

  it('keeps syncPushToken backward-compatible without re-prompting when blocked', async () => {
    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: false, status: 'denied', canAskAgain: false,
    } as never);
    await expect(syncPushToken(true)).resolves.toBe(false);
    expect(ExpoNotifications.requestPermissionsAsync).not.toHaveBeenCalled();

    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);
    await expect(syncPushToken(false)).resolves.toBe(true);

    jest.mocked(ExpoNotifications.getPermissionsAsync).mockResolvedValueOnce({
      granted: true, status: 'granted', canAskAgain: true,
    } as never);
    jest.mocked(registerPushToken).mockRejectedValueOnce(new Error('Token rejected'));
    await expect(syncPushToken(false)).rejects.toThrow('Token rejected');
  });
});
