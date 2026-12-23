import '../test/chatHost';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { accountInactive, ApiError, requireRelayAccess, setRelayAccess, type AccountAccess } from '../src/service/api';
import * as Messenger from '../src/service/Messenger';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import ActivationView from '../src/views/ActivationView';
import SignupView from '../src/views/SignupView';
import { useAccountAccess, useInviteResponseError } from '../src/views/useAccountAccess';

let mockRestricted = false;
jest.mock('../src/service/config', () => ({
  getApiUrl: () => 'http://test.invalid',
  loadApiUrl: async () => {},
  loadThemePreference: jest.fn(),
  POLL_INTERVAL_MS: 60000,
}));
jest.mock('../src/service/LocalStore', () => ({
  read: async () => mockRestricted,
  peek: () => mockRestricted,
  write: async (_key: string, value: boolean) => { mockRestricted = value; },
}));
jest.mock('../src/service/Messenger', () => ({
  refreshAccess: jest.fn(),
  claimInvite: jest.fn(),
  SignupServerChanged: class extends Error {},
}));

const getStringAsync = jest.fn<Promise<string>, []>();
Object.assign(jest.requireMock('expo-clipboard'), { getStringAsync });

const inviteCode = 'Ab-_9'.repeat(8) + 'xY0';
const usernameNotice = 'You can’t change your username after signup.';
const platform = Platform.OS;
const control = (label: string) => screen.getByLabelText(label);
const tap = (label: string) => act(async () => { await fireEvent.press(control(label)); });
const restricted: AccountAccess = { status: 0, mode: 'ENFORCED', canUseApp: false, canInvite: false, canClaimInvite: true };
const grace: AccountAccess = { status: 0, mode: 'GRACE', canUseApp: true, canInvite: false, canClaimInvite: true };
const verified: AccountAccess = { status: 1, mode: 'ENFORCED', canUseApp: true, canInvite: true, canClaimInvite: false };
const stableOnError = jest.fn();

function foregroundEvent() {
  let change!: (status: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') change = listener;
    return { remove: jest.fn() };
  });
  return () => act(async () => change('active'));
}

beforeEach(() => {
  jest.resetAllMocks();
  mockRestricted = false;
});
afterEach(() => {
  setRelayAccess(true);
  jest.restoreAllMocks();
  Platform.OS = platform;
});

describe('Invite entry', () => {
  test('signup reads only on Paste and submits the exact trimmed code only on Create account', async () => {
    const onSubmit = jest.fn();
    const onMoveFromOldPhone = jest.fn();
    let finishPaste!: (text: string) => void;
    getStringAsync.mockReturnValue(new Promise((resolve) => { finishPaste = resolve; }));
    render(<SignupView onSubmit={onSubmit} onMoveFromOldPhone={onMoveFromOldPhone} />);
    fireEvent.changeText(control('Username'), 'user123');
    fireEvent(control('Invite code'), 'focus');
    expect(getStringAsync).not.toHaveBeenCalled();
    fireEvent.press(control('Paste'));
    fireEvent.press(control('Paste'));
    expect(getStringAsync).toHaveBeenCalledTimes(1);
    expect(control('Paste')).toBeDisabled();
    expect(control('Paste')).toHaveProp('aria-busy', true);
    expect(screen.getByText('Paste')).toBeVisible();
    expect(control('Create account')).toBeDisabled();
    expect(control('Move from my old phone')).toBeDisabled();
    fireEvent.press(control('Move from my old phone'));
    expect(onMoveFromOldPhone).not.toHaveBeenCalled();
    await act(async () => finishPaste(` \n${inviteCode}\t `));
    expect(control('Paste')).toBeEnabled();
    expect(control('Paste')).toHaveProp('aria-busy', false);
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    expect(screen.getByText('Code pasted.')).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(onSubmit).not.toHaveBeenCalled();
    await tap('Create account');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ username: 'user123', inviteCode });
  });

  test('activation keeps a labeled Paste action at large text sizes without submitting on paste', async () => {
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    jest.spyOn(native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
    const onSubmit = jest.fn();
    getStringAsync.mockResolvedValue(inviteCode);
    render(<ActivationView username="user123" onSubmit={onSubmit} onRefresh={jest.fn()} onOpenSettings={jest.fn()} />);
    const paste = screen.getByRole('button', { name: 'Paste' });
    expect(paste).toHaveProp('accessibilityHint', 'Paste the invite code from your clipboard');
    expect(screen.getByText('Invite code')).toBeVisible();
    expect(screen.getByText('Paste')).toBeVisible();
    fireEvent(paste, 'focus');
    expect(getStringAsync).not.toHaveBeenCalled();
    await tap('Paste');
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('checks the username and rejects malformed codes on explicit submit without silently repairing them', async () => {
    const onSubmit = jest.fn();
    render(<SignupView onSubmit={onSubmit} />);
    expect(screen.getByText(usernameNotice)).toBeVisible();
    expect(control('Username')).toHaveProp('accessibilityHint', expect.stringContaining(usernameNotice));
    fireEvent.changeText(control('Username'), 'Upper');
    fireEvent.changeText(control('Invite code'), inviteCode);
    await tap('Create account');
    expect(control('Username')).toHaveProp('aria-invalid', true);
    expect(screen.getByText(usernameNotice)).toBeVisible();
    expect(screen.getByText(/Invalid username\. Use 4-30 lowercase letters or numbers\./)).toBeVisible();
    fireEvent.changeText(control('Username'), 'user123');
    for (const code of [inviteCode.slice(1), inviteCode + 'x', inviteCode.replace('-', '- '), inviteCode.replace('_', '/')]) {
      fireEvent.changeText(control('Invite code'), code);
      expect(screen.queryByText(/invalid or expired/i)).toBeNull();
      await tap('Create account');
      expect(screen.getByText(/invalid or expired/i)).toHaveProp('accessibilityLiveRegion', 'polite');
      expect(control('Invite code')).toHaveDisplayValue(code);
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('failed and empty clipboard reads preserve manual entry without exposing native errors', async () => {
    getStringAsync.mockRejectedValueOnce(new Error('native detail')).mockResolvedValueOnce('   ');
    render(<SignupView onSubmit={jest.fn()} />);
    for (const draft of ['first', 'second']) {
      fireEvent.changeText(control('Invite code'), draft);
      await tap('Paste');
      expect(screen.getByText(/could not paste/i)).toBeTruthy();
      expect(screen.queryByText(/native detail/)).toBeNull();
      expect(control('Invite code')).toHaveDisplayValue(draft);
    }
  });

  test('transfer needs no invite, but an unfinished signup can only retry the saved account', async () => {
    const props = { onSubmit: jest.fn(), onMoveFromOldPhone: jest.fn(), onRetry: jest.fn() };
    const view = render(<SignupView {...props} />);
    const transfer = screen.getByRole('button', { name: 'Move from my old phone' });
    expect(transfer).toHaveProp('accessibilityHint', 'No invite needed.');
    fireEvent.press(screen.getByText('No invite needed.'));
    expect(props.onMoveFromOldPhone).toHaveBeenCalledTimes(1);
    fireEvent.changeText(control('Invite code'), inviteCode);
    view.rerender(<SignupView {...props} pendingUsername="saved123" error="Try again later." />);
    expect(screen.getByText('@saved123')).toBeTruthy();
    expect(screen.queryByText(usernameNotice)).toBeNull();
    expect(screen.getByText('Try again later.')).toBeTruthy();
    for (const label of ['Username', 'Invite code', 'Paste', 'Create account', 'Move from my old phone']) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(props.onRetry).not.toHaveBeenCalled();
    await tap('Retry signup');
    expect(props.onRetry).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
    view.rerender(<SignupView {...props} />);
    expect(control('Invite code')).toHaveDisplayValue('');
  });

  test('the light web preview permits local entry and settings but no signup or transfer', async () => {
    Platform.OS = 'web';
    const props = { onSubmit: jest.fn(), onMoveFromOldPhone: jest.fn(), onOpenSettings: jest.fn() };
    getStringAsync.mockResolvedValue(inviteCode);
    render(<ThemeContext.Provider value="light"><SignupView {...props} /></ThemeContext.Provider>);
    expect(control('Username')).toBeDisabled();
    const notice = screen.getByText(usernameNotice);
    expect(control('Username').props['aria-describedby'].split(' ')).toContain(notice.props.nativeID);
    expect(screen.getByText(/use the mobile app/i)).toBeTruthy();
    expect(screen.queryByLabelText('Move from my old phone')).toBeNull();
    await tap('Paste');
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    fireEvent.changeText(control('Invite code'), 'edited');
    expect(control('Invite code')).toHaveDisplayValue('edited');
    expect(screen.queryByText('Code pasted.')).toBeNull();
    expect(control('Create account')).toBeDisabled();
    await tap('Create account');
    expect(props.onSubmit).not.toHaveBeenCalled();
    await tap('Settings');
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  test('activation accepts native paste or typing, checks separately, and only offers Continue during grace', async () => {
    const props = { username: 'user123', onSubmit: jest.fn(), onRefresh: jest.fn(), onOpenSettings: jest.fn() };
    const view = render(<ActivationView {...props} />);
    expect(screen.getByText(/signed in as @user123/i)).toBeTruthy();
    expect(screen.queryByText(usernameNotice)).toBeNull();
    expect(screen.queryByLabelText('Continue')).toBeNull();
    expect(props.onRefresh).not.toHaveBeenCalled();
    await tap('Check again');
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.changeText(control('Invite code'), ` \n${inviteCode}\t`);
    expect(getStringAsync).not.toHaveBeenCalled();
    expect(props.onSubmit).not.toHaveBeenCalled();
    await tap('Activate account');
    expect(props.onSubmit).toHaveBeenCalledWith(inviteCode);
    const onContinue = jest.fn();
    view.rerender(<ActivationView {...props} onContinue={onContinue} />);
    await tap('Continue');
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  test('an in-flight activation locks editing, submission, refresh and navigation until completion', async () => {
    let finish!: () => void;
    const onSubmit = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const onRefresh = jest.fn();
    const onContinue = jest.fn();
    render(<ActivationView username="user123" onSubmit={onSubmit} onRefresh={onRefresh}
      onOpenSettings={jest.fn()} onContinue={onContinue} />);
    fireEvent.changeText(control('Invite code'), inviteCode);
    fireEvent.press(control('Activate account'));
    for (const label of ['Invite code', 'Paste', 'Activate account', 'Check again', 'Continue', 'Settings']) {
      expect(control(label)).toBeDisabled();
    }
    fireEvent.press(control('Activate account'));
    fireEvent.press(control('Check again'));
    fireEvent.press(control('Continue'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(control('Continue')).toBeEnabled();
  });

  test('InviteScreen announces server errors with role alert and scrolls to top respecting reduced motion', async () => {
    const native = jest.requireMock<Record<string, unknown>>('react-native');
    let onReduceMotionChange: ((enabled: boolean) => void) | undefined;
    native.AccessibilityInfo = {
      isReduceMotionEnabled: jest.fn().mockResolvedValue(false),
      addEventListener: jest.fn((event: string, listener: (enabled: boolean) => void) => {
        if (event === 'reduceMotionChanged') onReduceMotionChange = listener;
        return { remove: jest.fn() };
      }),
    };
    const scrollTo = jest.fn();
    const createNodeMock = (node: { props: unknown }) =>
      (node.props as Record<string, unknown> | undefined)?.keyboardShouldPersistTaps === 'handled' ? { scrollTo } : null;
    const baseProps = {
      username: 'user123',
      onSubmit: jest.fn(),
      onRefresh: jest.fn(),
      onOpenSettings: jest.fn(),
    };

    try {
      const view = render(<ActivationView {...baseProps} />, { createNodeMock });
      await act(async () => {});
      expect(scrollTo).not.toHaveBeenCalled();
      expect(screen.queryByRole('alert')).toBeNull();

      view.rerender(<ActivationView {...baseProps} error="First error" />);
      expect(screen.getByRole('alert')).toHaveTextContent('First error');
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true });

      // Rerendering with the same error does not scroll again.
      view.rerender(<ActivationView {...baseProps} error="First error" />);
      expect(scrollTo).toHaveBeenCalledTimes(1);

      // Clearing the error does not scroll.
      view.rerender(<ActivationView {...baseProps} error={undefined} />);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('alert')).toBeNull();

      // Enabling reduce motion makes the next error scroll non-animated.
      act(() => { onReduceMotionChange?.(true); });
      view.rerender(<ActivationView {...baseProps} error="Rate limited" />);
      expect(screen.getByRole('alert')).toHaveTextContent('Rate limited');
      expect(scrollTo).toHaveBeenCalledTimes(2);
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });

      act(() => { onReduceMotionChange?.(false); });
      view.unmount();
    } finally {
      delete native.AccessibilityInfo;
    }
  });

  test('scales the display title at large fontScale so Activate your account stays on word boundaries', () => {
    const flattenStyle = (style: unknown) =>
      Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    const dims = jest.spyOn(native, 'useWindowDimensions');
    const props = { username: 'user123', onSubmit: jest.fn(), onRefresh: jest.fn(), onOpenSettings: jest.fn() };

    dims.mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 1 });
    const view = render(<ActivationView {...props} />);
    const defaultTitle = screen.getByRole('header', { name: 'Activate your account' });
    expect(flattenStyle(defaultTitle.props.style).fontSize).toBe(40);
    expect(defaultTitle.props.maxFontSizeMultiplier).toBe(1.4);

    dims.mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
    view.rerender(<ActivationView {...props} />);
    const largeTitle = screen.getByRole('header', { name: 'Activate your account' });
    expect(flattenStyle(largeTitle.props.style).fontSize).toBe(28);
    expect(largeTitle.props.maxFontSizeMultiplier).toBe(1.4);
  });

  test.each(['dark', 'light'] as const)('EntryField meets WCAG 1.4.11 idle border contrast and keeps a 2px focus ring when invalid in %s mode', async (mode) => {
    const flattenStyle = (style: unknown) =>
      Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
    const contrast = (a: string, b: string) => {
      const lum = (hex: string) => {
        const [r, g, bl] = [1, 3, 5]
          .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
          .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      };
      const x = lum(a);
      const y = lum(b);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };

    const colors = palettes[mode];
    render(
      <ThemeContext.Provider value={mode}>
        <SignupView onSubmit={jest.fn()} />
      </ThemeContext.Provider>,
    );
    const input = control('Invite code');
    const borderStyle = () => flattenStyle(input.parent?.props.style);

    // Idle border uses outline, passing WCAG 1.4.11 (>= 3:1) against both outer surface and field fill.
    expect(borderStyle()).toMatchObject({ borderWidth: 1, borderColor: colors.outline });
    expect(contrast(colors.outline, colors.surface)).toBeGreaterThanOrEqual(3);
    expect(contrast(colors.outline, colors.surfaceContainerHigh)).toBeGreaterThanOrEqual(3);

    // Focused valid border uses 2px primary.
    fireEvent(input, 'focus');
    expect(borderStyle()).toMatchObject({ borderWidth: 2, borderColor: colors.primary });

    // Blur and submit invalid code -> unfocused invalid border is 1px errorText.
    fireEvent(input, 'blur');
    fireEvent.changeText(control('Username'), 'user123');
    fireEvent.changeText(input, 'bad');
    await tap('Create account');
    expect(borderStyle()).toMatchObject({ borderWidth: 1, borderColor: colors.errorText });

    // Focusing an invalid field visibly distinguishes it with a 2px errorText border.
    fireEvent(input, 'focus');
    expect(borderStyle()).toMatchObject({ borderWidth: 2, borderColor: colors.errorText });
  });

  test('return-key flow advances from Username without blurring and submits from Invite code on Done', async () => {
    const onSignupSubmit = jest.fn();
    const codeFocus = jest.fn();
    const createNodeMock = (node: { props: unknown }) =>
      (node.props as Record<string, unknown> | undefined)?.accessibilityLabel === 'Invite code' ? { focus: codeFocus } : null;

    render(<SignupView onSubmit={onSignupSubmit} />, { createNodeMock });
    const username = control('Username');
    const code = control('Invite code');
    expect(username.props.returnKeyType).toBe('next');
    expect(username.props.submitBehavior).toBe('submit');
    expect(code.props.returnKeyType).toBe('done');

    fireEvent.changeText(username, 'user123');
    fireEvent(username, 'submitEditing');
    expect(codeFocus).toHaveBeenCalledTimes(1);

    fireEvent.changeText(code, inviteCode);
    await act(async () => { fireEvent(code, 'submitEditing'); });
    expect(onSignupSubmit).toHaveBeenCalledTimes(1);
    expect(onSignupSubmit).toHaveBeenCalledWith({ username: 'user123', inviteCode });
  });

  test('exposes the D5 logo as an accessible image and hides the decorative Settings icon', () => {
    render(<ActivationView username="user123" onSubmit={jest.fn()} onRefresh={jest.fn()} onOpenSettings={jest.fn()} />);
    const logo = screen.getByRole('image', { name: 'D5' });
    expect(logo.props.accessible).toBe(true);
    expect(logo.props.accessibilityRole).toBe('image');

    const settingsButton = screen.getByRole('button', { name: 'Settings' });
    const iconWrapper = settingsButton.children[0];
    expect(typeof iconWrapper).toBe('object');
    if (typeof iconWrapper === 'object' && iconWrapper !== null) {
      expect(iconWrapper.props['aria-hidden']).toBe(true);
      expect(iconWrapper.props.accessibilityElementsHidden).toBe(true);
      expect(iconWrapper.props.importantForAccessibility).toBe('no-hide-descendants');
    }
  });

  test('same-tick submit immediately after Paste checks running synchronously and never flashes invalid error', async () => {
    const onSubmit = jest.fn();
    let finishPaste!: (value: string) => void;
    getStringAsync.mockReturnValueOnce(new Promise(resolve => { finishPaste = resolve; }));

    render(<ActivationView username="user123" onSubmit={onSubmit} onRefresh={jest.fn()} onOpenSettings={jest.fn()} />);
    act(() => {
      fireEvent.press(control('Paste'));
      fireEvent.press(control('Activate account'));
    });

    expect(screen.queryByText(/invalid or expired/i)).toBeNull();
    expect(control('Invite code')).toHaveProp('aria-invalid', false);
    expect(onSubmit).not.toHaveBeenCalled();

    await act(async () => { finishPaste(inviteCode); });
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    expect(screen.getByText('Code pasted.')).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('Account access claim feedback', () => {
  test.each([
    ['invalid code', new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }), 'This code is invalid or has expired. Ask for a new one.'],
    ['rate limit', new ApiError(429, 'too many'), 'Too many attempts. Wait a moment and try again.'],
  ] as const)('preserves %s claimError across foreground resume and Check again while restricted', async (_, failure, expectedMessage) => {
    const foreground = foregroundEvent();
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(restricted)
      .mockResolvedValueOnce(restricted)
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockResolvedValueOnce(restricted);
    jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(failure);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(restricted);

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe(expectedMessage);

    // Background resume returning still-restricted must preserve feedback.
    await foreground();
    expect(result.current.claimError).toBe(expectedMessage);

    // Background resume hitting offline must preserve feedback and stay on restricted access.
    await foreground();
    expect(result.current.claimError).toBe(expectedMessage);
    expect(result.current.access).toEqual(restricted);

    // Explicit Check again (refresh) returning still-restricted must preserve feedback.
    await act(async () => { await result.current.refresh(); });
    expect(result.current.claimError).toBe(expectedMessage);
  });

  test.each([
    ['invalid code', new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }), 'This code is invalid or has expired. Ask for a new one.'],
    ['rate limit', new ApiError(429, 'too many'), 'Too many attempts. Wait a moment and try again.'],
  ] as const)('clears %s claimError only after a plain access check unlocks the account', async (_, failure, expectedMessage) => {
    const foreground = foregroundEvent();
    let resolveUnlock!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(restricted)
      .mockReturnValueOnce(new Promise(resolve => { resolveUnlock = resolve; }));
    jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(failure);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe(expectedMessage);

    await foreground();
    expect(result.current.claimError).toBe(expectedMessage);

    await act(async () => { resolveUnlock(verified); });
    expect(result.current.access).toEqual(verified);
    expect(result.current.claimError).toBeUndefined();
  });

  test('clears previous claimError when submitting a new invite code', async () => {
    let resolveClaim!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(restricted);
    jest.mocked(Messenger.claimInvite)
      .mockRejectedValueOnce(new ApiError(429, 'too many'))
      .mockReturnValueOnce(new Promise(resolve => { resolveClaim = resolve; }));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe('Too many attempts. Wait a moment and try again.');

    let pending!: Promise<void>;
    act(() => { pending = result.current.claim(inviteCode); });
    expect(result.current.claimError).toBeUndefined();

    await act(async () => {
      resolveClaim(verified);
      await pending;
    });
    expect(result.current.access).toEqual(verified);
    expect(result.current.claimError).toBeUndefined();
  });

  test.each([
    ['invalid code', new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }), 'This code is invalid or has expired. Ask for a new one.'],
    ['rate limit', new ApiError(429, 'too many'), 'Too many attempts. Wait a moment and try again.'],
  ] as const)('GRACE mode preserves %s claimError on foreground resume and keeps access mounted during refresh', async (_, failure, expectedMessage) => {
    const foreground = foregroundEvent();
    let resolveRefresh!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(grace)
      .mockResolvedValueOnce(grace)
      .mockReturnValueOnce(new Promise(resolve => { resolveRefresh = resolve; }));
    jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(failure);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(grace);

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe(expectedMessage);

    // Foreground resume returning GRACE still requires claiming an invite, so feedback must stay.
    await foreground();
    expect(result.current.access).toEqual(grace);
    expect(result.current.claimError).toBe(expectedMessage);

    // Explicit Check again (refresh) during GRACE keeps access=grace mounted while signaling local: 'connecting'.
    let pending!: Promise<void>;
    act(() => { pending = result.current.refresh(); });
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBe('connecting');

    await act(async () => {
      resolveRefresh(grace);
      await pending;
    });
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBeUndefined();
    expect(result.current.claimError).toBe(expectedMessage);
  });

  test('GRACE mode keeps access and claimError intact on offline resume, offline relay error, and 429, while entering local offline and still denying on 401', async () => {
    const foreground = foregroundEvent();
    const invalid = 'This code is invalid or has expired. Ask for a new one.';
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(grace)
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockRejectedValueOnce(new ApiError(429, 'rate limited'))
      .mockRejectedValueOnce(new ApiError(401, 'unauthorized'));
    jest.mocked(Messenger.claimInvite)
      .mockRejectedValueOnce(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(grace);

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe(invalid);

    // Offline foreground resume in GRACE keeps access=grace mounted while setting local='offline' so reconnect timers and Offline · Retry still work.
    await foreground();
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBe('offline');
    expect(result.current.claimError).toBe(invalid);
    expect(requireRelayAccess).toThrow();

    // Offline/5xx relay error in GRACE keeps access=grace mounted with local='offline'.
    act(() => { result.current.onRelayError(new ApiError(503, 'unavailable')); });
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBe('offline');
    expect(result.current.claimError).toBe(invalid);

    // 429 during foreground resume keeps access=grace mounted with local='offline'.
    await foreground();
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBe('offline');
    expect(result.current.claimError).toBe(invalid);

    // 401 denial must still revoke access and transition to denied.
    await foreground();
    expect(result.current.access).toBeNull();
    expect(result.current.accessFailure).toBe('denied');
    expect(requireRelayAccess).toThrow();
  });

  test('claim superseding an in-flight GRACE refresh transitions stranded local=connecting to local=offline on failure', async () => {
    let resolvePendingRefresh!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(grace)
      .mockReturnValueOnce(new Promise<AccountAccess>(resolve => { resolvePendingRefresh = resolve; }));
    jest.mocked(Messenger.claimInvite)
      .mockRejectedValueOnce(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(grace);

    // Explicit refresh puts GRACE into local='connecting' with relayPaused=true.
    let pendingRefresh!: Promise<void>;
    act(() => { pendingRefresh = result.current.refresh(); });
    expect(result.current.local).toBe('connecting');

    // User submits an invite code while refresh is still in flight; claim rejects with INVITE_INVALID.
    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.access).toEqual(grace);
    expect(result.current.local).toBe('offline');
    expect(result.current.claimError).toBe('This code is invalid or has expired. Ask for a new one.');

    // Late settlement of the superseded refresh must remain ignored.
    await act(async () => {
      resolvePendingRefresh(grace);
      await pendingRefresh;
    });
    expect(result.current.local).toBe('offline');
  });

  test('onAccountInactive while claimInvite is in flight does not drop the claim error or success result', async () => {
    let rejectFirstClaim!: (error: unknown) => void;
    let resolveSecondClaim!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(grace)
      .mockResolvedValue(restricted);
    jest.mocked(Messenger.claimInvite)
      .mockReturnValueOnce(new Promise((_, reject) => { rejectFirstClaim = reject; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveSecondClaim = resolve; }));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(grace);
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(1);

    // Start first claim; a concurrent relay 403 ACCOUNT_INACTIVE fires while it is in flight.
    let firstClaim!: Promise<void>;
    act(() => { firstClaim = result.current.claim(inviteCode); });
    act(() => { accountInactive(); });
    // Must not start a competing refreshAccess that overwrites latest.current.
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(1);
    expect(result.current.access?.canClaimInvite).toBe(true);
    expect(result.current.access?.canUseApp).toBe(false);
    expect(requireRelayAccess).toThrow();

    await act(async () => {
      rejectFirstClaim(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }));
      await firstClaim;
    });
    expect(result.current.claimError).toBe('This code is invalid or has expired. Ask for a new one.');
    expect(result.current.isChecking).toBe(false);

    // Start second claim; even if accountInactive fires again mid-flight, the winning claim still unlocks.
    setRelayAccess(true);
    let secondClaim!: Promise<void>;
    act(() => { secondClaim = result.current.claim(inviteCode); });
    act(() => { accountInactive(); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSecondClaim(verified);
      await secondClaim;
    });
    expect(result.current.access).toEqual(verified);
    expect(result.current.claimError).toBeUndefined();
    expect(result.current.isChecking).toBe(false);
    expect(requireRelayAccess).not.toThrow();
  });

  test.each([
    ['ENFORCED restricted', restricted],
    ['GRACE', grace],
  ] as const)('explicit Check again during %s surfaces inline feedback on offline, 503, and 429 without leaving ActivationView', async (_, initialAccess) => {
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(initialAccess)
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockRejectedValueOnce(new ApiError(429, 'too many'))
      .mockResolvedValueOnce(initialAccess);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(initialAccess);
    expect(result.current.claimError).toBeUndefined();

    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(initialAccess);
    expect(result.current.claimError).toBe('Could not confirm account access. Check your connection and try again.');

    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(initialAccess);
    expect(result.current.claimError).toBe('Could not confirm account access. Check your connection and try again.');

    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(initialAccess);
    expect(result.current.claimError).toBe('Too many attempts. Wait a moment and try again.');

    // Once Check again succeeds, the transient check error clears.
    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(initialAccess);
    expect(result.current.claimError).toBeUndefined();
  });

  test('claimInvite HTTP 400 omits username from its error message and clears on edit', async () => {
    jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(restricted);
    jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(new ApiError(400, 'bad request'));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe('Check your invite code and try again.');
    expect(result.current.claimError).not.toMatch(/username/i);

    act(() => { result.current.onClaimEdit(); });
    expect(result.current.claimError).toBeUndefined();
  });
});

describe('Clearing value-bound rejections on form unmount', () => {
  test.each([
    ['INVITE_INVALID', new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }), 'This code is invalid or has expired. Ask for a new one.'],
    ['username taken (409)', new ApiError(409, 'conflict'), 'That username is taken. Choose another one.'],
    ['bad request (400)', new ApiError(400, 'bad'), 'Check your username and invite code and try again.'],
  ] as const)('useInviteResponseError.clearValueBound clears %s', (_, error, expectedMessage) => {
    const { result } = renderHook(() => useInviteResponseError());
    act(() => {
      const report = result.current.begin();
      report(error);
    });
    expect(result.current.message).toBe(expectedMessage);

    act(() => { result.current.clearValueBound(); });
    expect(result.current.message).toBeUndefined();
  });

  test.each([
    ['rate limit (429)', new ApiError(429, 'too many'), 'Too many attempts. Wait a moment and try again.'],
    ['offline error', new ApiError(0, 'offline'), 'Could not confirm account access. Check your connection and try again.'],
    ['server changed', new Messenger.SignupServerChanged(), 'Restore the original server in Settings to finish signup.'],
    ['registration conflict', new ApiError(409, 'conflict', { code: 'REGISTRATION_CONFLICT' }), 'This signup could not be confirmed. Start a new attempt.'],
  ] as const)('useInviteResponseError.clearValueBound keeps global %s', (_, error, expectedMessage) => {
    const { result } = renderHook(() => useInviteResponseError());
    act(() => {
      const report = result.current.begin();
      report(error);
    });
    expect(result.current.message).toBe(expectedMessage);

    act(() => { result.current.clearValueBound(); });
    expect(result.current.message).toBe(expectedMessage);
  });

  test('clearValueBound ignores a late value-bound rejection but still surfaces a late rate-limit error', () => {
    const { result } = renderHook(() => useInviteResponseError());
    let reportValueBound!: (error: unknown) => void;
    act(() => { reportValueBound = result.current.begin(); });
    act(() => { result.current.clearValueBound(); });
    act(() => { reportValueBound(new ApiError(409, 'taken')); });
    expect(result.current.message).toBeUndefined();

    let reportRateLimit!: (error: unknown) => void;
    act(() => { reportRateLimit = result.current.begin(); });
    act(() => { result.current.clearValueBound(); });
    act(() => { reportRateLimit(new ApiError(429, 'too many')); });
    expect(result.current.message).toBe('Too many attempts. Wait a moment and try again.');
  });

  test('useAccountAccess.onClaimFormUnmount clears invalid-code error but preserves rate-limit warning', async () => {
    jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(restricted);
    jest.mocked(Messenger.claimInvite)
      .mockRejectedValueOnce(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }))
      .mockRejectedValueOnce(new ApiError(429, 'too many'));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe('This code is invalid or has expired. Ask for a new one.');

    act(() => { result.current.onClaimFormUnmount(); });
    expect(result.current.claimError).toBeUndefined();

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.claimError).toBe('Too many attempts. Wait a moment and try again.');

    act(() => { result.current.onClaimFormUnmount(); });
    expect(result.current.claimError).toBe('Too many attempts. Wait a moment and try again.');
  });

  test('SignupView and ActivationView invoke onUnmount only when InviteForm unmounts, not on rerenders', () => {
    const signupUnmount = jest.fn();
    const signup = render(<SignupView onSubmit={jest.fn()} onUnmount={() => signupUnmount()} />);
    signup.rerender(<SignupView onSubmit={jest.fn()} error="Server error" onUnmount={() => signupUnmount()} />);
    expect(signupUnmount).not.toHaveBeenCalled();

    // Switching SignupView to pendingUsername unmounts InviteForm.
    signup.rerender(<SignupView onSubmit={jest.fn()} pendingUsername="saved123" onUnmount={() => signupUnmount()} />);
    expect(signupUnmount).toHaveBeenCalledTimes(1);
    signup.unmount();
    expect(signupUnmount).toHaveBeenCalledTimes(1);

    const activationUnmount = jest.fn();
    const activation = render(
      <ActivationView username="user123" onSubmit={jest.fn()} onRefresh={jest.fn()}
        onOpenSettings={jest.fn()} onUnmount={() => activationUnmount()} />,
    );
    activation.rerender(
      <ActivationView username="user123" error="Invalid" onSubmit={jest.fn()} onRefresh={jest.fn()}
        onOpenSettings={jest.fn()} onUnmount={() => activationUnmount()} />,
    );
    expect(activationUnmount).not.toHaveBeenCalled();
    activation.unmount();
    expect(activationUnmount).toHaveBeenCalledTimes(1);
  });

  test('returning to SignupView after Settings clears username-taken error over blank inputs but keeps rate limit', async () => {
    const taken = 'That username is taken. Choose another one.';
    const rateLimit = 'Too many attempts. Wait a moment and try again.';
    const submitError = jest.fn<void, []>()
      .mockImplementationOnce(() => { throw new ApiError(409, 'taken'); })
      .mockImplementationOnce(() => { throw new ApiError(429, 'too many'); });

    function Harness({ showSettings }: { showSettings: boolean }) {
      const feedback = useInviteResponseError();
      if (showSettings) return null;
      return (
        <SignupView
          error={feedback.message}
          onRequestEdit={feedback.onEdit}
          onUnmount={feedback.clearValueBound}
          onSubmit={async () => {
            const report = feedback.begin();
            try {
              submitError();
            } catch (e) {
              report(e);
            }
          }}
        />
      );
    }

    const view = render(<Harness showSettings={false} />);
    fireEvent.changeText(control('Username'), 'reader');
    fireEvent.changeText(control('Invite code'), inviteCode);
    await tap('Create account');
    expect(screen.getByText(taken)).toBeVisible();

    // Navigate away to Settings and come back to an empty form.
    view.rerender(<Harness showSettings />);
    view.rerender(<Harness showSettings={false} />);
    expect(control('Username')).toHaveDisplayValue('');
    expect(screen.queryByText(taken)).toBeNull();

    // Rate-limit warning survives Settings round-trip.
    fireEvent.changeText(control('Username'), 'writer');
    fireEvent.changeText(control('Invite code'), inviteCode);
    await tap('Create account');
    expect(screen.getByText(rateLimit)).toBeVisible();

    view.rerender(<Harness showSettings />);
    view.rerender(<Harness showSettings={false} />);
    expect(screen.getByText(rateLimit)).toBeVisible();
  });

  test('ActivationView with useAccountAccess preserves errors on resume/refresh, clears invalid code on Settings return, and clears rate limit on unlock', async () => {
    const foreground = foregroundEvent();
    const invalid = 'This code is invalid or has expired. Ask for a new one.';
    const rateLimit = 'Too many attempts. Wait a moment and try again.';
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(restricted)
      .mockResolvedValueOnce(restricted)
      .mockResolvedValueOnce(restricted)
      .mockResolvedValueOnce(verified);
    jest.mocked(Messenger.claimInvite)
      .mockRejectedValueOnce(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }))
      .mockRejectedValueOnce(new ApiError(429, 'too many'));

    function Harness({ showSettings }: { showSettings: boolean }) {
      const access = useAccountAccess('user-1', stableOnError);
      if (showSettings || !access.access || access.access.canUseApp) return null;
      return (
        <ActivationView
          username="user123"
          error={access.claimError}
          onRequestEdit={access.onClaimEdit}
          onUnmount={access.onClaimFormUnmount}
          onSubmit={access.claim}
          onRefresh={access.refresh}
          onOpenSettings={jest.fn()}
        />
      );
    }

    const view = render(<Harness showSettings={false} />);
    fireEvent.changeText(await screen.findByLabelText('Invite code'), inviteCode);
    await tap('Activate account');
    expect(screen.getByText(invalid)).toBeVisible();

    // Switching apps to copy another code or tapping Check again preserves the invalid-code error.
    await foreground();
    expect(screen.getByText(invalid)).toBeVisible();
    await tap('Check again');
    expect(screen.getByText(invalid)).toBeVisible();

    // Navigating to Settings and returning to an empty form clears value-bound invalid-code feedback.
    view.rerender(<Harness showSettings />);
    view.rerender(<Harness showSettings={false} />);
    expect(control('Invite code')).toHaveDisplayValue('');
    expect(screen.queryByText(invalid)).toBeNull();

    // Global rate-limit warning survives Settings round-trip until a plain check unlocks the account.
    fireEvent.changeText(control('Invite code'), inviteCode);
    await tap('Activate account');
    expect(screen.getByText(rateLimit)).toBeVisible();
    view.rerender(<Harness showSettings />);
    view.rerender(<Harness showSettings={false} />);
    expect(screen.getByText(rateLimit)).toBeVisible();

    await tap('Check again');
    expect(screen.queryByText(rateLimit)).toBeNull();
  });
});

describe('Account access failure distinction and isChecking state', () => {
  test.each([
    ['401 unauthorized', new ApiError(401, 'unauthorized')],
    ['403 forbidden', new ApiError(403, 'forbidden')],
  ] as const)('marks accessFailure as denied on %s, preserves denial while offline, and clears on recovery', async (_, error) => {
    const foreground = foregroundEvent();
    jest.mocked(Messenger.refreshAccess)
      .mockRejectedValueOnce(error)
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockResolvedValueOnce(verified);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('denied');
    expect(requireRelayAccess).toThrow();

    // Losing connection must not downgrade or bypass a known denial.
    await foreground();
    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('denied');
    expect(requireRelayAccess).toThrow();

    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(verified);
    expect(result.current.accessFailure).toBeUndefined();
    expect(requireRelayAccess).not.toThrow();
  });

  test('marks accessFailure as denied when claimInvite returns 401 or 403', async () => {
    jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(restricted);
    jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(new ApiError(401, 'replaced'));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    await act(async () => { await result.current.claim(inviteCode); });
    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('denied');
    expect(requireRelayAccess).toThrow();
  });

  test.each([
    ['network offline (0)', new ApiError(0, 'offline')],
    ['request timeout (408)', new ApiError(408, 'timeout')],
    ['server unavailable (503)', new ApiError(503, 'unavailable')],
  ] as const)('marks accessFailure as unreachable on %s and clears it on recovery', async (_, error) => {
    jest.mocked(Messenger.refreshAccess)
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(verified);

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});

    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('unreachable');
    expect(requireRelayAccess).toThrow();

    await act(async () => { await result.current.refresh(); });
    expect(result.current.access).toEqual(verified);
    expect(result.current.accessFailure).toBeUndefined();
  });

  test('marks accessFailure as unreachable when an accountInactive follow-up check times out', async () => {
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(verified)
      .mockRejectedValueOnce(new ApiError(0, 'timeout'));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.access).toEqual(verified);

    await act(async () => { accountInactive(); });
    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('unreachable');
    expect(requireRelayAccess).toThrow();
  });

  test('marks accessFailure as denied and clears isChecking on a 401 relay error during an in-flight check', async () => {
    let resolveInFlight!: (access: AccountAccess) => void;
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(verified)
      .mockReturnValueOnce(new Promise(resolve => { resolveInFlight = resolve; }));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError));
    await act(async () => {});
    expect(result.current.isChecking).toBe(false);

    let pending!: Promise<void>;
    act(() => { pending = result.current.refresh(); });
    expect(result.current.isChecking).toBe(true);

    act(() => { result.current.onRelayError(new ApiError(401, 'unauthorized')); });
    expect(result.current.access).toBeNull();
    expect(result.current.local).toBeUndefined();
    expect(result.current.accessFailure).toBe('denied');
    expect(result.current.isChecking).toBe(false);
    expect(requireRelayAccess).toThrow();

    // The superseded check settling later must not overwrite the denial or toggle isChecking.
    await act(async () => {
      resolveInFlight(verified);
      await pending;
    });
    expect(result.current.access).toBeNull();
    expect(result.current.accessFailure).toBe('denied');
    expect(result.current.isChecking).toBe(false);
  });

  test('tracks isChecking across initial check, refresh, claim, superseded requests, and sign-out', async () => {
    let resolveInitial!: (access: AccountAccess) => void;
    let resolveFirstRefresh!: (access: AccountAccess) => void;
    let resolveSecondRefresh!: (access: AccountAccess) => void;
    let resolveClaim!: (access: AccountAccess) => void;
    let resolveSignOutCheck!: (access: AccountAccess) => void;

    jest.mocked(Messenger.refreshAccess)
      .mockReturnValueOnce(new Promise(resolve => { resolveInitial = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveFirstRefresh = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveSecondRefresh = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { resolveSignOutCheck = resolve; }));
    jest.mocked(Messenger.claimInvite)
      .mockReturnValueOnce(new Promise(resolve => { resolveClaim = resolve; }));

    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | undefined }) => useAccountAccess(userId, stableOnError),
      { initialProps: { userId: 'user-1' as string | undefined } },
    );

    // Initial check in flight.
    expect(result.current.isChecking).toBe(true);
    await act(async () => { resolveInitial(restricted); });
    expect(result.current.isChecking).toBe(false);

    // Superseded refresh: first settling must keep isChecking true until second finishes.
    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => { first = result.current.refresh(); });
    expect(result.current.isChecking).toBe(true);
    act(() => { second = result.current.refresh(); });
    expect(result.current.isChecking).toBe(true);

    await act(async () => {
      resolveFirstRefresh(verified);
      await first;
    });
    expect(result.current.isChecking).toBe(true);
    expect(result.current.access).toEqual(restricted);

    await act(async () => {
      resolveSecondRefresh(restricted);
      await second;
    });
    expect(result.current.isChecking).toBe(false);

    // Claim in flight.
    let pendingClaim!: Promise<void>;
    act(() => { pendingClaim = result.current.claim(inviteCode); });
    expect(result.current.isChecking).toBe(true);
    await act(async () => {
      resolveClaim(verified);
      await pendingClaim;
    });
    expect(result.current.isChecking).toBe(false);

    // Sign-out while check is in flight resets isChecking and clears decision.
    let signOutRefresh!: Promise<void>;
    act(() => { signOutRefresh = result.current.refresh(); });
    expect(result.current.isChecking).toBe(true);
    rerender({ userId: undefined });
    expect(result.current.isChecking).toBe(false);
    expect(result.current.access).toBeUndefined();
    expect(result.current.accessFailure).toBeUndefined();

    await act(async () => {
      resolveSignOutCheck(verified);
      await signOutRefresh;
    });
    expect(result.current.isChecking).toBe(false);
  });
});
