import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Platform, Share, StyleSheet } from 'react-native';
import Invitations, { type InvitationActions } from '../src/components/Invitations';
import { ApiError } from '../src/service/api';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', Pressable: 'Pressable', TouchableOpacity: 'TouchableOpacity', ActivityIndicator: 'ActivityIndicator',
  StyleSheet: {
    create: (s: unknown) => s,
    flatten: (s: unknown) => Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s,
  },
  useWindowDimensions: () => ({ width: 320, fontScale: 2 }),
  AccessibilityInfo: {
    isReduceMotionEnabled: jest.fn(async () => false),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  Animated: {
    Text: 'Text',
    Value: jest.fn(() => ({ setValue: jest.fn() })),
    timing: jest.fn(() => ({ start: jest.fn(), stop: jest.fn() })),
  },
  Easing: { out: jest.fn(), quad: jest.fn() },
  Platform: { OS: 'android' },
  Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../src/service/api', () => ({
  ApiError: class extends Error {
    status: number;
    constructor(status = 500, message = '') {
      super(message);
      this.status = status;
    }
  },
}));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });
const inviteCode = 'Aa_-'.padEnd(43, 'x');
const copy = () => act(async () => { fireEvent.press(screen.getByLabelText('Copy code')); });

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

it('reveals a newly created code immediately with one short native fade', async () => {
  await showInvitation('light', 60_000, createActions);

  expect(Animated.timing).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });

  expect(screen.getByText(inviteCode)).toBeTruthy();
  expect(screen.getByLabelText('Copy code')).toBeEnabled();
  expect(Animated.timing).toHaveBeenCalledTimes(1);
  const timing = jest.mocked(Animated.timing);
  expect(timing.mock.calls[0][1]).toMatchObject({ toValue: 1, duration: 180, useNativeDriver: true });
  expect(timing.mock.results[0].value.start).toHaveBeenCalledTimes(1);
  await copy();
  expect(Animated.timing).toHaveBeenCalledTimes(1);
});

const createActions = {
  onLoad: async () => null,
  onCreate: async () => ({ inviteCode, expiresAt: Date.now() + 60_000 }),
};

async function showInvitation(theme: 'light' | 'dark', lifetime: number, overrides?: Partial<InvitationActions>) {
  const onLoad = async () => ({ inviteCode, expiresAt: Date.now() + lifetime });
  const actions = { onLoad, onCreate: jest.fn(), onCancel: jest.fn(), ...overrides };
  const view = (disabled = false, nextActions = actions) => (
    <ThemeContext.Provider value={theme}>
      <Invitations actions={nextActions} disabled={disabled} />
    </ThemeContext.Provider>
  );
  const { rerender } = render(view());
  await act(async () => {});
  return { actions, update: (disabled: boolean, nextActions?: InvitationActions) => rerender(view(disabled, nextActions)) };
}

it.each(['enabled', 'unknown'] as const)('shows the code without motion when Reduce Motion is %s', async setting => {
  const preference = jest.mocked(AccessibilityInfo.isReduceMotionEnabled);
  let resolvePreference!: (enabled: boolean) => void;
  if (setting === 'enabled') preference.mockResolvedValueOnce(true);
  else preference.mockReturnValueOnce(new Promise(resolve => { resolvePreference = resolve; }));
  await showInvitation('light', 60_000, createActions);

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  expect(screen.getByText(inviteCode)).toBeTruthy();
  expect(Animated.timing).not.toHaveBeenCalled();

  if (setting === 'unknown') await act(async () => { resolvePreference(false); });
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('does not animate a result that arrives while disabled, even after re-enabling', async () => {
  let finish!: (invite: Awaited<ReturnType<InvitationActions['onCreate']>>) => void;
  const onCreate = () => new Promise<Awaited<ReturnType<InvitationActions['onCreate']>>>(resolve => { finish = resolve; });
  const { update } = await showInvitation('light', 60_000, { ...createActions, onCreate });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  update(true);
  await act(async () => { finish(await createActions.onCreate()); });
  expect(screen.getByText(inviteCode)).toBeTruthy();
  expect(screen.getByLabelText('Copy code')).toBeDisabled();
  update(false);
  expect(screen.getByLabelText('Copy code')).toBeEnabled();
  expect(Animated.timing).not.toHaveBeenCalled();
});

it('skips a result received in the background and does not replay on foregrounding', async () => {
  let finish!: (invite: Awaited<ReturnType<InvitationActions['onCreate']>>) => void;
  const onCreate = () => new Promise<Awaited<ReturnType<InvitationActions['onCreate']>>>(resolve => { finish = resolve; });
  const currentState = AppState.currentState;
  await showInvitation('light', 60_000, { ...createActions, onCreate });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  try {
    AppState.currentState = 'background';
    await act(async () => { finish(await createActions.onCreate()); });
    expect(screen.getByText(inviteCode)).toBeTruthy();
    const listeners = jest.mocked(AppState.addEventListener).mock.calls;
    AppState.currentState = 'active';
    act(() => { listeners.forEach(([, listener]) => listener('active')); });
    expect(Animated.timing).not.toHaveBeenCalled();
  } finally {
    AppState.currentState = currentState;
  }
});

it('stops the fade when Reduce Motion changes without replaying it', async () => {
  await showInvitation('light', 60_000, createActions);
  // Jest's mock typing picks the last overload (announcementFinished), not reduceMotionChanged.
  const subscribe = AccessibilityInfo.addEventListener as (
    event: 'reduceMotionChanged', listener: (enabled: boolean) => void,
  ) => ReturnType<typeof AccessibilityInfo.addEventListener>;
  const [, setReduceMotion] = jest.mocked(subscribe).mock.calls[0];
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  const timing = jest.mocked(Animated.timing);
  const { stop } = timing.mock.results[0].value;
  const { setValue } = jest.mocked(Animated.Value).mock.results[0].value;

  act(() => setReduceMotion(true));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(setValue).toHaveBeenLastCalledWith(1);
  expect(screen.getByText(inviteCode)).toBeTruthy();
  act(() => setReduceMotion(false));
  expect(timing).toHaveBeenCalledTimes(1);
});

it('stops an in-flight fade when refreshing and does not animate the loaded code', async () => {
  const { actions, update } = await showInvitation('light', 60_000, createActions);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  const timing = jest.mocked(Animated.timing);
  const { stop } = timing.mock.results[0].value;
  const setValue = jest.mocked(Animated.Value).mock.results[0].value.setValue;

  await act(async () => { update(false, { ...actions, onLoad: createActions.onCreate }); });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(setValue).toHaveBeenLastCalledWith(1);
  expect(timing).toHaveBeenCalledTimes(1);
  expect(screen.getByText(inviteCode)).toBeTruthy();
});

it('removes the reveal AppState listener as soon as the 180ms fade finishes while staying mounted', async () => {
  let completeReveal: ((result: { finished: boolean }) => void) | undefined;
  jest.mocked(Animated.timing).mockImplementationOnce(() => ({
    start: jest.fn((cb?: (result: { finished: boolean }) => void) => { completeReveal = cb; }),
    stop: jest.fn(),
    reset: jest.fn(),
  }));

  await showInvitation('light', 60_000, createActions);
  expect(AppState.addEventListener).not.toHaveBeenCalled();

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });
  expect(completeReveal).toBeDefined();
  const addListener = jest.mocked(AppState.addEventListener);
  expect(addListener).toHaveBeenCalledTimes(2);
  const revealSubscription = addListener.mock.results[0].value;
  const expirySubscription = addListener.mock.results[1].value;
  expect(revealSubscription.remove).not.toHaveBeenCalled();
  expect(expirySubscription.remove).not.toHaveBeenCalled();

  act(() => { completeReveal?.({ finished: true }); });
  expect(revealSubscription.remove).toHaveBeenCalledTimes(1);
  expect(expirySubscription.remove).not.toHaveBeenCalled();
  expect(screen.getByText(inviteCode)).toBeTruthy();
});

it('removes the reveal AppState listener immediately when backgrounding finishes the fade', async () => {
  await showInvitation('light', 60_000, createActions);
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Create invite code' })); });

  const addListener = jest.mocked(AppState.addEventListener);
  const [, onRevealAppState] = addListener.mock.calls[0];
  const revealSubscription = addListener.mock.results[0].value;
  const expirySubscription = addListener.mock.results[1].value;
  const { stop } = jest.mocked(Animated.timing).mock.results[0].value;
  const { setValue } = jest.mocked(Animated.Value).mock.results[0].value;

  act(() => { onRevealAppState('background'); });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(setValue).toHaveBeenLastCalledWith(1);
  expect(revealSubscription.remove).toHaveBeenCalledTimes(1);
  expect(expirySubscription.remove).not.toHaveBeenCalled();
});

it('refreshes copy feedback on repeat and restores the single-use label without hiding the code', async () => {
  await showInvitation('light', 60_000);
  await copy();
  act(() => jest.advanceTimersByTime(2000));
  await copy();
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.getByText('Code copied.')).toBeTruthy();
  expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(inviteCode);
  act(() => jest.advanceTimersByTime(2000));
  expect(screen.queryByText('Code copied.')).toBeNull();
  expect(screen.getByText('Single-use code')).toBeTruthy();
  expect(screen.getByText(inviteCode)).toBeTruthy();
});

it('keeps the expiry notice when a code expires during copy feedback', async () => {
  await showInvitation('dark', 500);
  await copy();
  act(() => jest.advanceTimersByTime(4000));
  expect(screen.getByText('Invitation expired.')).toBeTruthy();
  expect(screen.queryByText(inviteCode)).toBeNull();
  expect(screen.queryByText('Code copied.')).toBeNull();
});

it('keeps Create new code in place while a confirmed replacement is pending', async () => {
  let finish!: (invite: Awaited<ReturnType<InvitationActions['onCreate']>>) => void;
  const onCreate = jest.fn(() => new Promise<Awaited<ReturnType<InvitationActions['onCreate']>>>(resolve => { finish = resolve; }));
  await showInvitation('light', 60_000, { onCreate });
  expect(Animated.timing).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'Create another' }));
  expect(onCreate).not.toHaveBeenCalled();
  fireEvent.press(screen.getByRole('button', { name: 'Create new code' }));

  expect(screen.getByRole('button', { name: 'Create new code', busy: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Keep current code' })).toBeDisabled();
  expect(screen.getByText(inviteCode)).toBeTruthy();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  await act(async () => { finish({ inviteCode: 'replacement-code', expiresAt: Date.now() + 60_000 }); });

  expect(onCreate).toHaveBeenCalledTimes(1);
  expect(screen.getByText('replacement-code')).toBeTruthy();
  expect(Animated.timing).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Create another' })).toBeEnabled();
});

it('locks cancellation immediately but shows progress only if the request is slow', async () => {
  let fail!: (error: Error) => void;
  const onCancel = jest.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
  await showInvitation('dark', 60_000, { onCancel });
  fireEvent.press(screen.getByRole('button', { name: 'Cancel invitation' }));

  const cancel = screen.getByRole('button', { name: 'Cancel invitation', busy: true });
  expect(cancel).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Create another' })).toBeDisabled();
  fireEvent.press(cancel);
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  await act(async () => { jest.advanceTimersByTime(600); });
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).not.toBeNull();
  await act(async () => { fail(new Error('Offline')); });

  expect(screen.getByText('Could not cancel the invitation. Try again.')).toBeTruthy();
  expect(screen.getByText(inviteCode)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel invitation', busy: false })).toBeEnabled();
});

it('provides voice-control input labels matching visible text and accessible names on Copy and Share', async () => {
  await showInvitation('dark', 60_000);
  expect(screen.getByRole('button', { name: 'Copy code' }).props.accessibilityUserInputLabels).toEqual(['Copy', 'Copy code']);
  expect(screen.getByRole('button', { name: 'Share code' }).props.accessibilityUserInputLabels).toEqual(['Share', 'Share code']);
});

it('dims Cancel and Create new code on external disabled, while deferring dim during local pending actions', async () => {
  const { update } = await showInvitation('dark', 60_000);
  const colors = palettes.dark;
  const textColor = (text: string) => StyleSheet.flatten(screen.getByText(text).props.style).color;

  // Local pending action (Copy in flight) keeps Cancel visually steady via deferBusyFeedback.
  let finishCopy!: (ok: boolean) => void;
  jest.mocked(Clipboard.setStringAsync).mockImplementationOnce(() => new Promise(resolve => { finishCopy = resolve; }));
  fireEvent.press(screen.getByRole('button', { name: 'Copy code' }));
  expect(screen.getByRole('button', { name: 'Cancel invitation' })).toBeDisabled();
  expect(textColor('Cancel invitation')).toBe(colors.errorText);
  await act(async () => { finishCopy(true); });

  // External disabled (e.g. saving server URL) visually dims Cancel alongside Copy and Share.
  update(true);
  expect(textColor('Share')).toBe(colors.onSurfaceVariant);
  expect(textColor('Copy')).toBe(colors.onSurfaceVariant);
  expect(textColor('Cancel invitation')).toBe(colors.onSurfaceVariant);

  // External disabled also visually dims Create new code in confirmation mode.
  update(false);
  fireEvent.press(screen.getByRole('button', { name: 'Create another' }));
  expect(textColor('Create new code')).toBe(colors.onAction);
  update(true);
  expect(textColor('Keep current code')).toBe(colors.onSurfaceVariant);
  expect(textColor('Create new code')).toBe(colors.onSurfaceVariant);
});

it('sets aria-level=3 on the Invite someone heading on web so it never nests h1 inside Settings h2', async () => {
  const platformMock = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    await showInvitation('dark', 60_000);
    const heading = screen.getByRole('header', { name: 'Invite someone' });
    expect(heading.props['aria-level']).toBe(3);
  } finally {
    platformMock.restore();
  }
});

it.each([
  ['429 rate limit', new ApiError(429, 'rate limited'), 'Invitation limit reached. Try again later.'],
  ['network error', new Error('Offline'), 'Could not create an invitation. Try again.'],
] as const)(
  'does not swallow in-flight onCreate %s with Invitation expired when the previous invite expires',
  async (_label, failure, expectedMessage) => {
    let failCreate!: (error: Error) => void;
    const onCreate = jest.fn(() => new Promise<Awaited<ReturnType<InvitationActions['onCreate']>>>((_, reject) => {
      failCreate = reject;
    }));
    await showInvitation('dark', 500, { onCreate });

    fireEvent.press(screen.getByRole('button', { name: 'Create another' }));
    fireEvent.press(screen.getByRole('button', { name: 'Create new code' }));
    expect(onCreate).toHaveBeenCalledTimes(1);

    // Previous invite expires while replacement create is still in flight.
    act(() => { jest.advanceTimersByTime(500); });
    expect(screen.queryByText(inviteCode)).toBeNull();
    expect(screen.queryByText('Invitation expired.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create invite code', busy: true })).toBeDisabled();

    // Rejection from onCreate surfaces its real error (not 'Invitation expired.') and unlocks Create invite code.
    await act(async () => { failCreate(failure); });
    expect(screen.getByText(expectedMessage)).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(expectedMessage);
    expect(screen.queryByText('Invitation expired.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create invite code', busy: false })).toBeEnabled();
  },
);

it.each(['cancel', 'share'] as const)(
  'clears pending and unlocks Create invite code when invite expires while %s is in flight',
  async (op) => {
    let finishPending!: () => void;
    const onCancel = jest.fn(() => new Promise<void>(resolve => { finishPending = resolve; }));
    if (op === 'share') {
      jest.mocked(Share.share).mockImplementationOnce(
        () => new Promise(resolve => { finishPending = () => resolve({ action: 'sharedAction' }); }),
      );
    }
    await showInvitation('dark', 500, { onCancel });

    fireEvent.press(screen.getByRole('button', { name: op === 'cancel' ? 'Cancel invitation' : 'Share code' }));
    act(() => { jest.advanceTimersByTime(500); });

    expect(screen.getByText('Invitation expired.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create invite code', busy: false })).toBeEnabled();

    // Stale completion of the expired operation must not overwrite the expiry notice or lock anything.
    await act(async () => { finishPending(); });
    expect(screen.getByText('Invitation expired.')).toBeTruthy();
    expect(screen.queryByText('Invitation cancelled.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Create invite code', busy: false })).toBeEnabled();
  },
);

it('keeps notice live region always mounted without noisy Loading or Single-use code live announcements', async () => {
  let resolveLoad!: (invite: Awaited<ReturnType<InvitationActions['onLoad']>>) => void;
  const onLoad = jest.fn(() => new Promise<Awaited<ReturnType<InvitationActions['onLoad']>>>(resolve => {
    resolveLoad = resolve;
  }));
  const onCancel = jest.fn().mockRejectedValueOnce(new Error('Offline'));

  render(<Invitations actions={{ onLoad, onCreate: jest.fn(), onCancel }} />);

  // Initial loading message is NOT a live region (no noisy mount speech).
  const loading = screen.getByText('Loading invitation…');
  expect(loading.props.accessibilityLiveRegion).toBeUndefined();

  // Notice live region is already mounted on initial render with empty text and polite live region.
  const noticeNode = screen.getByTestId('invitations-notice');
  expect(noticeNode.props.accessibilityLiveRegion).toBe('polite');
  expect(noticeNode.props.accessibilityRole).toBeUndefined();
  expect(noticeNode).toHaveTextContent('');

  await act(async () => { resolveLoad({ inviteCode, expiresAt: Date.now() + 60_000 }); });
  expect(screen.getByTestId('invitations-notice')).toBe(noticeNode);

  // 'Single-use code' is static text, NEVER a live region (so 3s after Copy cannot announce it).
  const singleUse = screen.getByText('Single-use code');
  expect(singleUse.props.accessibilityLiveRegion).toBeUndefined();

  // Copy updates the always-mounted notice live region to 'Code copied.', then clears back to '' after 3s.
  await copy();
  expect(screen.getByText('Code copied.')).toBe(noticeNode);
  expect(noticeNode.props.accessibilityLiveRegion).toBe('polite');
  expect(noticeNode.props.accessibilityRole).toBeUndefined();

  act(() => { jest.advanceTimersByTime(3000); });
  expect(screen.getByTestId('invitations-notice')).toBe(noticeNode);
  expect(noticeNode).toHaveTextContent('');
  expect(screen.getByText('Single-use code').props.accessibilityLiveRegion).toBeUndefined();

  // Error notice updates the SAME always-mounted node and sets role="alert".
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Cancel invitation' })); });
  expect(screen.getByText('Could not cancel the invitation. Try again.')).toBe(noticeNode);
  expect(noticeNode.props.accessibilityRole).toBe('alert');
  expect(noticeNode.props.accessibilityLiveRegion).toBe('polite');
});
