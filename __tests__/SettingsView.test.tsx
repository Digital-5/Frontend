import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Share, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import InboxProtection from '../src/components/InboxProtection';
import { ApiError } from '../src/service/api';
import { setApiUrl } from '../src/service/config';
import SettingsView from '../src/views/SettingsView';
import type { ThemePreference } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  Switch: 'Switch',
  ScrollView: 'ScrollView',
  TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator',
  Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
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
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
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
        onReadProtection: jest.fn(async () => true), onReadRequests: jest.fn(async () => []),
        onEnableProtection: jest.fn(), onAccept: jest.fn(), onDecline: jest.fn(), onBlock: jest.fn(),
      },
      lastError: '', onClearError: jest.fn(), onError: jest.fn(), onBack: jest.fn(),
      themePreference: 'dark' as const, onChangeTheme: jest.fn(),
      notifications: { enabled: true, error: '', onEnable: jest.fn() },
      invitationActions: actions, onServerChange: jest.fn(),
    };
    return { invite, actions, props };
  }

  const press = (label: string) => act(async () => { fireEvent.press(screen.getByLabelText(label)); });

  describe('Screen security', () => {
    const toggle = () => screen.getByRole('switch', { name: 'Screen security' });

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

    it('ignores changes while busy and allows retry after a failed save without exposing details', async () => {
      const { props } = invitationSettings();
      let rejectSave!: (reason: Error) => void;
      const onChange = jest.fn(async (_enabled: boolean) => {})
        .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectSave = reject; }));
      const view = (busy: boolean) => <SettingsView {...props} account={null} screenSecurity={{ enabled: false, busy, onChange }} />;
      const { rerender } = render(view(true));
      await act(async () => {});
      expect(screen.getByRole('switch', { name: 'Screen security', busy: true })).toBeDisabled();
      fireEvent(toggle(), 'valueChange', true);
      expect(onChange).not.toHaveBeenCalled();

      rerender(view(false));
      act(() => {
        fireEvent(toggle(), 'valueChange', true);
        fireEvent(toggle(), 'valueChange', true);
      });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(toggle()).toBeDisabled();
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
      expect(code.props.selectable).toBe(true);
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
