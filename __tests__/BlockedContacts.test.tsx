import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActivityIndicator, Alert, Platform } from 'react-native';
import BlockedContacts, { type BlockedContactsActions } from '../src/components/BlockedContacts';
import { ScreenPrivacy } from '../src/components/ScreenPrivacy';
import { ApiError, type BlockedContact } from '../src/service/api';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test' }));

const alice: BlockedContact = { senderId: 'aaaaaaaa-0000-4400-8000-aaaaaaaaaaaa', username: 'alice' };
const bob: BlockedContact = { senderId: 'bbbbbbbb-0000-4400-8000-bbbbbbbbbbbb', username: 'bob' };

const flatStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
    : ((style as Record<string, unknown>) ?? {});

function deferred<T>() {
  let resolve!: (_value: T) => void;
  let reject!: (_reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const makeActions = (overrides: Partial<BlockedContactsActions> = {}): BlockedContactsActions => ({
  onReadBlocked: jest.fn(async () => []),
  onUnblock: jest.fn(async () => {}),
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
});

test('renders empty state and explanatory copy when no contacts are blocked', async () => {
  const actions = makeActions();
  render(<BlockedContacts actions={actions} />);
  expect(screen.getByText('Checking blocked contacts…')).toBeTruthy();

  await screen.findByText('No blocked contacts');
  expect(screen.getByText(/can’t send you messages or delivery requests/i)).toBeTruthy();
  expect(screen.getByText(/aren’t notified/i)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Refresh blocked contacts' })).toBeEnabled();
});

test('shows blocked @usernames and requires confirmation via PrivacyModal before unblocking', async () => {
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
    .mockResolvedValueOnce([alice, bob])
    .mockResolvedValueOnce([bob]);
  const onUnblock = jest.fn(async () => {});
  const actions = makeActions({ onReadBlocked, onUnblock });

  const view = (covered: boolean) => (
    <ScreenPrivacy covered={covered}>
      <BlockedContacts actions={actions} />
    </ScreenPrivacy>
  );
  const { rerender } = render(view(false));

  await screen.findByText('2 blocked contacts');
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(screen.getByText('@bob')).toBeTruthy();

  const unblockAlice = screen.getByRole('button', { name: 'Unblock @alice' });
  expect(flatStyle(unblockAlice.props.style).minHeight).toBe(48);

  // Tapping Unblock opens confirmation dialog without mutating or calling native Alert.
  act(() => { fireEvent.press(unblockAlice); });
  expect(onUnblock).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();

  const title = screen.getByRole('header', { name: 'Unblock @alice?' });
  expect(title).toBeTruthy();
  expect(screen.queryByText(/are you sure/i)).toBeNull();
  expect(screen.getByText(/Messages sent while blocked won’t be delivered/i)).toBeTruthy();
  expect(screen.getByText(/still needs your permission to message a protected inbox/i)).toBeTruthy();

  // ScreenPrivacy covers the confirmation PrivacyModal on app backgrounding.
  rerender(view(true));
  expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
  rerender(view(false));

  // Cancel dismisses without unblocking.
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Cancel' })); });
  expect(onUnblock).not.toHaveBeenCalled();
  expect(screen.queryByText('Unblock @alice?')).toBeNull();

  // Confirm Unblock calls onUnblock, refreshes list, and shows non-blocking confirmation.
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Unblock' })); });
  expect(onUnblock).toHaveBeenCalledTimes(1);
  expect(onUnblock).toHaveBeenCalledWith(alice.senderId);
  expect(onReadBlocked).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('@alice')).toBeNull();
  expect(screen.getByText('@bob')).toBeTruthy();
  expect(screen.getByText('1 blocked contact')).toBeTruthy();
  expect(screen.getByText('Contact unblocked.')).toBeTruthy();
});

test('guards double-taps, locks dismissal while unblocking, and shows delayed progress at 200ms', async () => {
  jest.useFakeTimers();
  try {
    const unblockOp = deferred<void>();
    const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
      .mockResolvedValueOnce([alice])
      .mockResolvedValueOnce([]);
    const onUnblock = jest.fn(() => unblockOp.promise);
    const actions = makeActions({ onReadBlocked, onUnblock });

    render(<BlockedContacts actions={actions} />);
    await act(async () => {});
    expect(screen.getByText('@alice')).toBeTruthy();

    act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
    const confirmBtn = () => screen.getByRole('button', { name: 'Unblock' });
    const cancelBtn = () => screen.getByRole('button', { name: 'Cancel' });

    act(() => {
      fireEvent.press(confirmBtn());
      fireEvent.press(confirmBtn());
    });
    expect(onUnblock).toHaveBeenCalledTimes(1);
    expect(confirmBtn()).toBeBusy();
    expect(confirmBtn()).toBeDisabled();
    expect(cancelBtn()).toBeDisabled();

    // Escape / Cancel cannot dismiss while unblock is in flight.
    fireEvent(screen.getByText('Unblock @alice?'), 'accessibilityEscape');
    fireEvent.press(cancelBtn());
    expect(screen.getByText('Unblock @alice?')).toBeTruthy();

    // Delayed progress appears at 200ms, silent at 199ms.
    act(() => { jest.advanceTimersByTime(199); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).not.toBeNull();

    await act(async () => { unblockOp.resolve(undefined); });
    expect(screen.queryByText('Unblock @alice?')).toBeNull();
    expect(screen.getByText('No blocked contacts')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('dismisses unblock dialog via VoiceOver escape and web backdrop without calling onUnblock', async () => {
  const onUnblock = jest.fn(async () => {});
  const actions = makeActions({
    onReadBlocked: jest.fn(async () => [alice]),
    onUnblock,
  });

  const platformMock = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    render(<BlockedContacts actions={actions} />);
    await screen.findByText('@alice');

    act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
    expect(screen.getByText('Unblock @alice?')).toBeTruthy();

    fireEvent(screen.getByText('Unblock @alice?'), 'accessibilityEscape');
    expect(screen.queryByText('Unblock @alice?')).toBeNull();

    // Reopen and tap web backdrop View.
    act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
    const backdrop = screen.UNSAFE_getAllByProps({ 'aria-hidden': true }).find(
      (node) => typeof node.props.onResponderRelease === 'function',
    );
    expect(backdrop).toBeTruthy();
    act(() => { fireEvent(backdrop!, 'responderRelease'); });
    expect(screen.queryByText('Unblock @alice?')).toBeNull();
    expect(onUnblock).not.toHaveBeenCalled();
  } finally {
    platformMock.restore();
  }
});

test.each([404, 405, 501])('gracefully handles HTTP %i on older relays and lets the user re-check', async (status) => {
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
    .mockRejectedValueOnce(new ApiError(status, 'Not supported'))
    .mockResolvedValueOnce([]);
  const actions = makeActions({ onReadBlocked });

  render(<BlockedContacts actions={actions} />);
  await screen.findByText('Blocked contacts are not available on this relay.');
  expect(screen.queryByText('No blocked contacts')).toBeNull();

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Check blocked contacts again' })); });
  expect(screen.getByText('No blocked contacts')).toBeTruthy();
  expect(onReadBlocked).toHaveBeenCalledTimes(2);
});

test('shows error alert on failed unblock and requires read-only re-check before offering another edit', async () => {
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
    .mockResolvedValueOnce([alice])
    .mockResolvedValueOnce([alice]);
  const onUnblock = jest.fn(async () => { throw new Error('lost response'); });
  const actions = makeActions({ onReadBlocked, onUnblock });

  render(<BlockedContacts actions={actions} />);
  await screen.findByText('@alice');

  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Unblock' })); });

  expect(screen.queryByText('Unblock @alice?')).toBeNull();
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent('Could not confirm blocked contacts.');
  expect(alert.props.accessibilityLiveRegion).toBe('polite');
  expect(screen.queryByRole('button', { name: 'Unblock @alice' })).toBeNull();

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Check blocked contacts again' })); });
  expect(screen.getByText('@alice')).toBeTruthy();
  expect(onUnblock).toHaveBeenCalledTimes(1);
});

test('keeps controls dimmed and blocks taps when externally disabled or refreshing, with progress clear of text', async () => {
  jest.useFakeTimers();
  try {
    const refresh = deferred<BlockedContact[]>();
    const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
      .mockResolvedValueOnce([alice])
      .mockImplementationOnce(() => refresh.promise);
    const actions = makeActions({ onReadBlocked });

    const { rerender } = render(<BlockedContacts actions={actions} disabled />);
    await act(async () => {});

    const rowUnblock = screen.getByRole('button', { name: 'Unblock @alice' });
    const refreshBtn = screen.getByRole('button', { name: 'Refresh blocked contacts' });
    expect(rowUnblock).toBeDisabled();
    expect(refreshBtn).toBeDisabled();
    expect(Number(flatStyle(rowUnblock.props.style).opacity)).toBeLessThan(1);
    fireEvent.press(rowUnblock);
    fireEvent.press(refreshBtn);
    expect(screen.queryByText('Unblock @alice?')).toBeNull();
    expect(onReadBlocked).toHaveBeenCalledTimes(1);

    rerender(<BlockedContacts actions={actions} disabled={false} />);
    act(() => {
      fireEvent.press(screen.getByRole('button', { name: 'Refresh blocked contacts' }));
      fireEvent.press(screen.getByRole('button', { name: 'Refresh blocked contacts' }));
    });
    expect(onReadBlocked).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Refresh blocked contacts' })).toBeBusy();
    expect(screen.getByRole('button', { name: 'Unblock @alice' })).toBeDisabled();

    act(() => { jest.advanceTimersByTime(200); });
    const progressStyle = flatStyle(screen.UNSAFE_getByType(ActivityIndicator).parent?.props.style);
    const progressFootprint = Number(progressStyle.end ?? 0) + Number(progressStyle.width ?? 0);
    const btnStyle = flatStyle(screen.getByRole('button', { name: 'Refresh blocked contacts' }).props.style);
    expect(Number(btnStyle.paddingHorizontal ?? 0)).toBeGreaterThan(progressFootprint);

    await act(async () => { refresh.resolve([alice]); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test.each(['dark', 'light'] as const)('uses non-destructive neutral styling and legible contrast for Unblock in %s mode', async (mode) => {
  const colors = palettes[mode];
  const actions = makeActions({ onReadBlocked: jest.fn(async () => [alice]) });
  render(
    <ThemeContext.Provider value={mode}>
      <BlockedContacts actions={actions} />
    </ThemeContext.Provider>,
  );
  await screen.findByText('@alice');

  const btn = screen.getByRole('button', { name: 'Unblock @alice' });
  const btnStyle = flatStyle(btn.props.style);
  const btnBg = String(btnStyle.backgroundColor);
  const labelColor = String(flatStyle(screen.getByText('Unblock').props.style).color);
  expect(btnBg).toBe(colors.surfaceContainerHigh);
  expect(btnStyle.borderWidth).toBeUndefined();
  expect(labelColor).not.toBe(colors.error);
  expect(labelColor).not.toBe(colors.errorText);
  expect(contrastRatio(labelColor, btnBg)).toBeGreaterThanOrEqual(4.5);

  // Confirm button inside modal is primary, never error red.
  act(() => { fireEvent.press(btn); });
  const confirmLabelColor = String(flatStyle(screen.getByText('Unblock').props.style).color);
  expect(confirmLabelColor).toBe(colors.onAction);
  expect(confirmLabelColor).not.toBe(colors.errorText);
});

test('keeps status text accessibilityLiveRegion="polite" mounted continuously across state transitions', async () => {
  const initial = deferred<BlockedContact[]>();
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
    .mockImplementationOnce(() => initial.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([alice]);
  const actions = makeActions({ onReadBlocked });

  render(<BlockedContacts actions={actions} />);
  const statusNode = screen.getByText('Checking blocked contacts…');
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { initial.resolve([]); });
  expect(screen.getByText('No blocked contacts')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Refresh blocked contacts' })); });
  expect(screen.getByText('Could not confirm blocked contacts.')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Check blocked contacts again' })); });
  expect(screen.getByText('1 blocked contact')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');
});

test('refreshes when refreshSignal increments and queues cleanly if a refresh is already running', async () => {
  const first = deferred<BlockedContact[]>();
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValueOnce([alice]);
  const actions = makeActions({ onReadBlocked });

  const { rerender } = render(<BlockedContacts actions={actions} refreshSignal={0} />);
  expect(onReadBlocked).toHaveBeenCalledTimes(1);

  // Increment while initial load is still in flight -> queues follow-up refresh.
  rerender(<BlockedContacts actions={actions} refreshSignal={1} />);
  expect(onReadBlocked).toHaveBeenCalledTimes(1);

  await act(async () => { first.resolve([]); });
  expect(onReadBlocked).toHaveBeenCalledTimes(2);
  expect(screen.getByText('@alice')).toBeTruthy();
});

test('does not run follow-up reads or state updates after unmounting mid-unblock', async () => {
  const unblockOp = deferred<void>();
  const onReadBlocked = jest.fn<Promise<BlockedContact[]>, []>().mockResolvedValue([alice]);
  const onUnblock = jest.fn(() => unblockOp.promise);
  const actions = makeActions({ onReadBlocked, onUnblock });

  const { unmount } = render(<BlockedContacts actions={actions} />);
  await screen.findByText('@alice');

  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock @alice' })); });
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock' })); });
  expect(onUnblock).toHaveBeenCalledTimes(1);

  unmount();
  await act(async () => { unblockOp.resolve(undefined); });
  expect(onReadBlocked).toHaveBeenCalledTimes(1);
});
