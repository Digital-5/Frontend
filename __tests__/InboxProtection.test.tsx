import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActivityIndicator } from 'react-native';
import InboxProtection from '../src/components/InboxProtection';
import { ApiError } from '../src/service/api';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test' }));

const request = { senderId: 's1', username: 'reader', requestId: 'request-1' };

const flatStyle = (style: unknown): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : ((style as Record<string, unknown>) ?? {});

function deferred<T>() {
  let resolve!: (_value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test.each([
  ['Refresh requests', 'Refresh requests'],
  ['Enable inbox protection', 'Enable inbox protection'],
  ['Accept request from reader', 'Accept'],
])('keeps the screen steady during a quick %s action', async (name, label) => {
  const refresh = deferred<typeof request[]>();
  const decision = deferred<void>();
  const onReadRequests = jest.fn(async () => [request]);
  if (label === 'Refresh requests') onReadRequests.mockResolvedValueOnce([request]).mockImplementationOnce(() => refresh.promise);
  const actions = {
    onReadProtection: jest.fn(async () => false),
    onReadRequests,
    onEnableProtection: jest.fn(() => decision.promise),
    onAccept: jest.fn(() => decision.promise),
    onDecline: jest.fn(),
    onBlock: jest.fn(),
  };
  render(<InboxProtection actions={actions} />);
  const heading = await screen.findByText('Inbox protection is off');
  const button = () => screen.getByLabelText(name);
  const labelStyle = screen.getByText(label).props.style;
  const invoke = label === 'Refresh requests' ? onReadRequests : label === 'Accept' ? actions.onAccept : actions.onEnableProtection;
  const callsBefore = invoke.mock.calls.length;
  act(() => {
    fireEvent.press(button());
    fireEvent.press(button());
  });

  expect(invoke).toHaveBeenCalledTimes(callsBefore + 1);
  expect(button()).toBeBusy();
  expect(button()).toBeDisabled();
  const other = label === 'Refresh requests' ? 'Accept request from reader' : 'Refresh requests';
  const otherButton = screen.getByLabelText(other);
  expect(otherButton).not.toBeBusy();
  expect(otherButton).toBeDisabled();
  expect(screen.getByText('Inbox protection is off')).toBe(heading);
  expect(screen.queryByText('Enabling inbox protection…')).toBeNull();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  expect(screen.getByText(label).props.style).toEqual(labelStyle);

  await act(async () => {
    if (label === 'Refresh requests') refresh.resolve([]);
    else decision.resolve(undefined);
  });
  const refreshed = screen.getByLabelText('Refresh requests');
  expect(refreshed).not.toBeBusy();
  expect(refreshed).toBeEnabled();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  if (label === 'Enable inbox protection') {
    expect(screen.getByText('Inbox protection is on')).toBeTruthy();
    expect(onReadRequests).toHaveBeenCalledTimes(1);
    expect(actions.onReadProtection).toHaveBeenCalledTimes(1);
  }
});

test('visually dims locked controls and shows delayed progress after 200ms on the active pending button', async () => {
  jest.useFakeTimers();
  try {
    const decision = deferred<void>();
    const actions = {
      onReadProtection: jest.fn(async () => false),
      onReadRequests: jest.fn(async () => [request]),
      onEnableProtection: jest.fn(),
      onAccept: jest.fn(() => decision.promise),
      onDecline: jest.fn(),
      onBlock: jest.fn(),
    };
    render(<InboxProtection actions={actions} />);
    await act(async () => {});
    expect(screen.getByText('Inbox protection is off')).toBeTruthy();

    act(() => { fireEvent.press(screen.getByLabelText('Accept request from reader')); });

    // Other locked controls show visible disabled appearance (opacity + muted label).
    for (const otherName of ['Decline request from reader', 'Block request from reader', 'Refresh requests', 'Enable inbox protection']) {
      const other = screen.getByLabelText(otherName);
      expect(other).toBeDisabled();
      expect(Number(flatStyle(other.props.style).opacity)).toBeLessThan(1);
    }
    expect(flatStyle(screen.getByText('Decline').props.style).color).toBe(palettes.dark.onSurfaceVariant);

    // Delayed progress: silent at 199ms, visible at 200ms on the active button.
    act(() => { jest.advanceTimersByTime(199); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).not.toBeNull();

    // Clears immediately on completion and restores unlocked appearance.
    await act(async () => { decision.resolve(undefined); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    expect(flatStyle(screen.getByLabelText('Refresh requests').props.style).opacity).toBeUndefined();
  } finally {
    jest.useRealTimers();
  }
});

test('visually dims all controls and blocks taps when externally disabled', async () => {
  const actions = {
    onReadProtection: jest.fn(async () => false),
    onReadRequests: jest.fn(async () => [request]),
    onEnableProtection: jest.fn(),
    onAccept: jest.fn(),
    onDecline: jest.fn(),
    onBlock: jest.fn(),
  };
  render(<InboxProtection actions={actions} disabled />);
  await screen.findByText('Inbox protection is off');

  for (const name of ['Enable inbox protection', 'Accept request from reader', 'Decline request from reader', 'Block request from reader', 'Refresh requests']) {
    const control = screen.getByLabelText(name);
    expect(control).toBeDisabled();
    expect(Number(flatStyle(control.props.style).opacity)).toBeLessThan(1);
    fireEvent.press(control);
  }
  expect(actions.onEnableProtection).not.toHaveBeenCalled();
  expect(actions.onAccept).not.toHaveBeenCalled();
  expect(actions.onDecline).not.toHaveBeenCalled();
  expect(actions.onBlock).not.toHaveBeenCalled();
  expect(actions.onReadRequests).toHaveBeenCalledTimes(1);
});

test('recovers cleanly from a stale delivery request via Check inbox again', async () => {
  jest.useFakeTimers();
  try {
    const stale = new ApiError(409, 'Stale', { code: 'STALE_DELIVERY_REQUEST' });
    const reload = deferred<typeof request[]>();
    const onReadRequests = jest.fn(async () => [request])
      .mockResolvedValueOnce([request])
      .mockImplementationOnce(() => reload.promise);
    const actions = {
      onReadProtection: jest.fn(async () => true),
      onReadRequests,
      onEnableProtection: jest.fn(),
      onAccept: jest.fn(async () => { throw stale; }),
      onDecline: jest.fn(),
      onBlock: jest.fn(),
    };
    render(<InboxProtection actions={actions} />);
    await act(async () => {});

    await act(async () => { fireEvent.press(screen.getByLabelText('Accept request from reader')); });
    expect(screen.getByText('This request is no longer current. Check your inbox again before accepting.')).toBeTruthy();

    act(() => {
      fireEvent.press(screen.getByLabelText('Check inbox again'));
      fireEvent.press(screen.getByLabelText('Check inbox again'));
    });
    expect(onReadRequests).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Check inbox again')).toBeBusy();
    act(() => { jest.advanceTimersByTime(200); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).not.toBeNull();

    await act(async () => { reload.resolve([]); });
    expect(screen.getByText('No pending requests')).toBeTruthy();
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('keeps DelayedProgress clear of Accept, Decline, and Block labels and stacks narrow layouts', async () => {
  jest.useFakeTimers();
  try {
    const decision = deferred<void>();
    const actions = {
      onReadProtection: jest.fn(async () => false),
      onReadRequests: jest.fn(async () => [request]),
      onEnableProtection: jest.fn(),
      onAccept: jest.fn(() => decision.promise),
      onDecline: jest.fn(),
      onBlock: jest.fn(),
    };
    render(<InboxProtection actions={actions} />);
    await act(async () => {});

    // Narrow layout (260px at fontScale 1) must stack so 3 padded decision buttons never squeeze labels.
    fireEvent(screen.getByText('Incoming delivery requests'), 'layout', { nativeEvent: { layout: { width: 260 } } });
    for (const name of ['Accept request from reader', 'Decline request from reader', 'Block request from reader']) {
      expect(flatStyle(screen.getByLabelText(name).props.style).flexBasis).toBe('100%');
    }

    // Trigger delayed progress and measure its real trailing footprint (end + width).
    act(() => { fireEvent.press(screen.getByLabelText('Accept request from reader')); });
    act(() => { jest.advanceTimersByTime(200); });
    const progressStyle = flatStyle(screen.UNSAFE_getByType(ActivityIndicator).parent?.props.style);
    const progressFootprint = Number(progressStyle.end ?? 0) + Number(progressStyle.width ?? 0);
    expect(progressFootprint).toBeGreaterThan(0);

    for (const name of [
      'Accept request from reader',
      'Decline request from reader',
      'Block request from reader',
      'Enable inbox protection',
      'Refresh requests',
    ]) {
      const style = flatStyle(screen.getByLabelText(name).props.style);
      const trailingPadding = Number(style.paddingEnd ?? style.paddingRight ?? style.paddingHorizontal ?? 0);
      expect(trailingPadding).toBeGreaterThan(progressFootprint);
    }

    await act(async () => { decision.resolve(undefined); });
  } finally {
    jest.useRealTimers();
  }
});

function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test.each(['dark', 'light'] as const)(
  'drops primary fill on disabled Accept button in %s mode so disabled label stays legible',
  async mode => {
    const colors = palettes[mode];
    const decline = deferred<void>();
    const actions = {
      onReadProtection: jest.fn(async () => false),
      onReadRequests: jest.fn(async () => [request]),
      onEnableProtection: jest.fn(),
      onAccept: jest.fn(),
      onDecline: jest.fn(() => decline.promise),
      onBlock: jest.fn(),
    };
    const view = (disabled = false) => (
      <ThemeContext.Provider value={mode}>
        <InboxProtection actions={actions} disabled={disabled} />
      </ThemeContext.Provider>
    );
    const { rerender } = render(view(true));
    await screen.findByText('Inbox protection is off');

    const assertDisabledAcceptContrast = () => {
      const accept = screen.getByLabelText('Accept request from reader');
      const acceptStyle = flatStyle(accept.props.style);
      const acceptBg = String(acceptStyle.backgroundColor);
      const acceptFg = String(flatStyle(screen.getByText('Accept').props.style).color);
      const alpha = Number(acceptStyle.opacity ?? 1);
      expect(acceptBg).toBe(colors.surfaceContainerHigh);
      expect(acceptFg).toBe(colors.onSurfaceVariant);
      expect(alpha).toBeLessThan(1);
      expect(alpha).toBeGreaterThanOrEqual(0.75);
      // Verify alpha-composited contrast over the Settings card background (>= 3:1 in both themes).
      const blend = (hex: string, bg: string, a: number) => {
        const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
        const [r1, g1, b1] = p(hex);
        const [r2, g2, b2] = p(bg);
        const c = (u: number, v: number) => Math.round(u * a + v * (1 - a)).toString(16).padStart(2, '0');
        return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
      };
      const compositedFg = blend(acceptFg, colors.surfaceContainerLow, alpha);
      const compositedBg = blend(acceptBg, colors.surfaceContainerLow, alpha);
      expect(contrastRatio(compositedFg, compositedBg)).toBeGreaterThanOrEqual(3.0);
    };

    // Externally disabled Accept drops primary background.
    assertDisabledAcceptContrast();

    // Unlocked Accept uses primary background and high-contrast surface label.
    rerender(view(false));
    expect(flatStyle(screen.getByLabelText('Accept request from reader').props.style).backgroundColor).toBe(colors.primary);
    expect(flatStyle(screen.getByText('Accept').props.style).color).toBe(colors.surface);

    // Locked by another pending decision (Decline) also drops primary background on Accept.
    act(() => { fireEvent.press(screen.getByLabelText('Decline request from reader')); });
    assertDisabledAcceptContrast();

    await act(async () => { decline.resolve(undefined); });
  },
);

test('keeps status text accessibilityLiveRegion="polite" mounted continuously across state transitions', async () => {
  const initialRead = deferred<boolean>();
  const enable = deferred<void>();
  const stale = new ApiError(409, 'Stale', { code: 'STALE_DELIVERY_REQUEST' });
  const actions = {
    onReadProtection: jest.fn(() => initialRead.promise),
    onReadRequests: jest.fn(async () => [request]),
    onEnableProtection: jest.fn(() => enable.promise),
    onAccept: jest.fn(async () => { throw stale; }),
    onDecline: jest.fn(),
    onBlock: jest.fn(),
  };
  render(<InboxProtection actions={actions} />);

  const statusNode = screen.getByText('Checking inbox controls…');
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { initialRead.resolve(false); });
  expect(screen.getByText('Inbox protection is off')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  act(() => { fireEvent.press(screen.getByLabelText('Enable inbox protection')); });
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { enable.resolve(undefined); });
  expect(screen.getByText('Inbox protection is on')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { fireEvent.press(screen.getByLabelText('Accept request from reader')); });
  expect(screen.getByText('This request is no longer current. Check your inbox again before accepting.')).toBe(statusNode);
  expect(statusNode.props.accessibilityLiveRegion).toBe('polite');
});

test('stacks decision buttons on 360-412px phones so symmetric 30px padding never squeezes Accept/Decline/Block mid-word', async () => {
  const actions = {
    onReadProtection: jest.fn(async () => false),
    onReadRequests: jest.fn(async () => [request]),
    onEnableProtection: jest.fn(async () => {}),
    onAccept: jest.fn(async () => {}),
    onDecline: jest.fn(async () => {}),
    onBlock: jest.fn(async () => {}),
  };
  const view = render(<InboxProtection actions={actions} />);
  await screen.findByText('Inbox protection is off');

  // 412px phone inside SettingsView (72px horizontal padding) -> 340px contentWidth: must stack.
  fireEvent(view.UNSAFE_root.children[0] as any, 'layout', { nativeEvent: { layout: { width: 340, height: 200 } } });
  expect(flatStyle(screen.getByLabelText('Decline request from reader').props.style).flexBasis).toBe('100%');

  // Wider layout (>= 364px contentWidth at fontScale 1) has >= 56px text width per button: stays horizontal.
  fireEvent(view.UNSAFE_root.children[0] as any, 'layout', { nativeEvent: { layout: { width: 380, height: 200 } } });
  expect(flatStyle(screen.getByLabelText('Decline request from reader').props.style).flexBasis).toBe(116);
});
