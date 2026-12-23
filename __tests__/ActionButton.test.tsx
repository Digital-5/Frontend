import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, ActivityIndicator, Platform, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import ActionButton, { DelayedProgress } from '../src/components/ActionButton';
import Icon from '../src/components/Icon';
import ScreenHeader from '../src/components/ScreenHeader';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', Pressable: 'Pressable', TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator',
  Platform: { OS: 'android' },
  AccessibilityInfo: {
    isReduceMotionEnabled: jest.fn(async () => false),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style,
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 12, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true, __DEV__: true });

const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
const spinner = () => screen.UNSAFE_queryByType(ActivityIndicator);

it('uses a static progress glyph when reduced motion is enabled', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValueOnce(true);
  render(<ActionButton label="Save" busy onPress={jest.fn()} />);
  advance(200);
  await act(async () => {});
  expect(spinner()).toBeNull();
  expect(screen.UNSAFE_getByType(Icon).props.name).toBe('clock');
  expect(screen.getByRole('button', { name: 'Save', busy: true })).toBeDisabled();
});

beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
});
afterEach(() => { jest.useRealTimers(); });

it('locks Save and Reset immediately without flashing the gradient or label on short writes', () => {
  const onSave = jest.fn();
  const buttons = (action?: 'save' | 'reset') => (
    <>
      <ActionButton deferBusyFeedback label="Save" busy={action === 'save'} disabled={!!action} onPress={onSave} />
      <ActionButton deferBusyFeedback label="Reset" variant="secondary" busy={action === 'reset'} disabled={!!action} onPress={jest.fn()} />
    </>
  );
  const { rerender } = render(buttons());
  const gradient = screen.UNSAFE_getByType(LinearGradient);
  const save = screen.getByText('Save');
  const reset = screen.getByText('Reset');
  const resetStyle = reset.props.style;
  fireEvent.press(screen.getByLabelText('Save'));
  expect(onSave).toHaveBeenCalledTimes(1);

  for (const action of ['save', 'reset'] as const) {
    rerender(buttons(action));
    expect(screen.getByRole('button', { name: 'Save', busy: action === 'save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reset', busy: action === 'reset' })).toBeDisabled();
    advance(199);
    expect(spinner()).toBeNull();
    expect(screen.UNSAFE_getByType(LinearGradient)).toBe(gradient);
    expect(screen.getByText('Save')).toBe(save);
    expect(screen.getByText('Reset')).toBe(reset);
    expect(reset.props.style).toEqual(resetStyle);
    rerender(buttons());
    expect(screen.getByLabelText('Save')).toBeEnabled();
    expect(screen.getByLabelText('Reset')).toBeEnabled();
  }
  advance(500);
  expect(spinner()).toBeNull();
});

it('shows slow progress without moving the label or replacing the icon, even across rerenders', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const check = (busy: boolean) => (
    <ActionButton deferBusyFeedback label="Check now" variant="secondary" icon="refresh" busy={busy} onPress={jest.fn()} />
  );
  const { rerender } = render(check(false));
  const label = screen.getByText('Check now');
  const icon = screen.UNSAFE_getByType(Icon);
  const buttonStyle = label.parent?.props.style;
  await act(async () => { rerender(check(true)); });
  advance(100);
  rerender(check(true));
  advance(99);
  expect(spinner()).toBeNull();
  advance(1);
  expect(spinner()?.parent).toHaveStyle({ position: 'absolute' });
  expect(screen.UNSAFE_getByType(Icon)).toBe(icon);
  expect(screen.getByText('Check now')).toBe(label);
  expect(label.parent?.props.style).toEqual(buttonStyle);

  rerender(check(false));
  expect(screen.getByRole('button', { name: 'Check now', busy: false })).toBeEnabled();
  expect(spinner()).toBeNull();
});

it('starts a fresh delay on retry, including when the button stays disabled', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const save = (busy: boolean) => (
    <ActionButton deferBusyFeedback label="Save" busy={busy} disabled onPress={jest.fn()} />
  );
  const { rerender, unmount } = render(save(true));
  await act(async () => { jest.advanceTimersByTime(200); });
  expect(spinner()).not.toBeNull();
  rerender(save(false));
  expect(spinner()).toBeNull();
  rerender(save(true));
  advance(199);
  expect(spinner()).toBeNull();
  unmount();
  expect(jest.getTimerCount()).toBe(0);
});

it.each(['primary', 'inline'] as const)('keeps a fast %s action visually stable while locked', (variant) => {
  const onPress = jest.fn();
  const button = (busy: boolean) => (
    <ActionButton label={busy ? 'Creating…' : 'Create account'} variant={variant} icon="refresh" busy={busy} onPress={onPress} />
  );
  const { rerender } = render(button(false));
  const idle = screen.getByRole('button', { name: 'Create account' });
  fireEvent.press(idle);
  const label = screen.getByText('Create account');
  const icon = screen.UNSAFE_getByType(Icon);
  const faceStyle = () => {
    const style = label.parent?.props.style;
    return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style);
  };
  const face = faceStyle();
  const labelStyle = label.props.style;

  rerender(button(true));
  advance(199);
  const pending = screen.getByRole('button', { name: 'Create account', busy: true });
  expect(pending).toBeDisabled();
  fireEvent.press(pending);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(spinner()).toBeNull();
  expect(screen.getByText('Create account')).toBe(label);
  expect(screen.UNSAFE_getByType(Icon)).toBe(icon);
  expect(faceStyle()).toEqual(face);
  expect(label.props.style).toEqual(labelStyle);

  rerender(button(false));
  expect(screen.getByRole('button', { name: 'Create account', busy: false })).toBeEnabled();
  advance(500);
  expect(spinner()).toBeNull();
});

it.each(['primary', 'secondary', 'inline'] as const)(
  'passes accessibilityUserInputLabels through on native %s buttons and omits it on web',
  (variant) => {
    const labels = ['Copy', 'Copy code'];
    const view = () => (
      <ActionButton
        label="Copy"
        accessibilityLabel="Copy code"
        accessibilityUserInputLabels={labels}
        variant={variant}
        onPress={jest.fn()}
      />
    );
    const { rerender } = render(view());
    expect(screen.getByRole('button', { name: 'Copy code' }).props.accessibilityUserInputLabels).toEqual(labels);

    const platformMock = jest.replaceProperty(Platform, 'OS', 'web');
    try {
      rerender(view());
      const webButton = screen.getByRole('button', { name: 'Copy code' });
      expect(webButton.props.accessibilityUserInputLabels).toBeUndefined();
      expect('accessibilityUserInputLabels' in webButton.props).toBe(false);
    } finally {
      platformMock.restore();
    }
  },
);

it('hides decorative Icon instances by default and exposes Icon when accessibilityLabel is provided', () => {
  const { rerender } = render(<Icon name="refresh" size={18} color="#fff" />);
  const decorative = screen.UNSAFE_getByType(Ionicons);
  expect(decorative.props.accessible).toBe(false);
  expect(decorative.props.accessibilityElementsHidden).toBe(true);
  expect(decorative.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(decorative.props['aria-hidden']).toBe(true);

  rerender(<Icon name="refresh" size={18} color="#fff" accessibilityLabel="Refresh status" />);
  const labeled = screen.UNSAFE_getByType(Ionicons);
  expect(labeled.props.accessible).toBe(true);
  expect(labeled.props.accessibilityLabel).toBe('Refresh status');
  expect(labeled.props['aria-hidden']).toBeUndefined();
  expect(labeled.props.accessibilityElementsHidden).toBeUndefined();
});

it('hides the ScreenHeader back icon from accessibility while keeping the Back button labeled', () => {
  render(<ScreenHeader title="Settings" onBack={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
  const icon = screen.UNSAFE_getByType(Ionicons);
  expect(icon.props.accessible).toBe(false);
  expect(icon.props.accessibilityElementsHidden).toBe(true);
  expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(icon.props['aria-hidden']).toBe(true);
  expect(icon.parent?.parent?.props['aria-hidden']).toBe(true);
  expect(icon.parent?.parent?.props.accessibilityElementsHidden).toBe(true);
  expect(icon.parent?.parent?.props.importantForAccessibility).toBe('no-hide-descendants');
});

it('shares a single reduceMotionChanged listener across concurrent busy ActionButtons and DelayedProgress', async () => {
  const remove = jest.fn();
  const addListener = jest.mocked(AccessibilityInfo.addEventListener);
  addListener.mockClear();
  addListener.mockReturnValue({ remove } as never);
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);

  const { unmount } = render(
    <>
      <ActionButton label="First" busy onPress={jest.fn()} />
      <ActionButton label="Second" busy onPress={jest.fn()} />
      <DelayedProgress busy color="#fff" />
    </>,
  );
  await act(async () => {});

  expect(addListener).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();

  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

it.each(['primary', 'secondary', 'danger', 'link'] as const)(
  'uses symmetric horizontal padding on %s ActionButton while keeping DelayedProgress clear of labels',
  async (variant) => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
    render(<ActionButton label="Submit" variant={variant} busy onPress={jest.fn()} />);
    await act(async () => { jest.advanceTimersByTime(200); });

    const label = screen.getByText('Submit');
    const faceStyle = StyleSheet.flatten(label.parent?.props.style);
    expect(faceStyle.paddingHorizontal).toBe(30);
    expect(faceStyle.paddingStart).toBeUndefined();
    expect(faceStyle.paddingEnd).toBeUndefined();

    const progressStyle = StyleSheet.flatten(spinner()?.parent?.props.style);
    const footprint = Number(progressStyle.end ?? 0) + Number(progressStyle.width ?? 0);
    expect(faceStyle.paddingHorizontal).toBeGreaterThan(footprint);
  },
);

it('uses balanced horizontal padding on inline ActionButton and reserves trailing lane when progress is visible', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const view = (busy: boolean) => (
    <ActionButton label="Paste" variant="inline" busy={busy} onPress={jest.fn()} />
  );
  const { rerender } = render(view(false));
  const faceStyle = () => {
    const raw = screen.getByText('Paste').parent?.props.style;
    return StyleSheet.flatten(typeof raw === 'function' ? raw({ pressed: false }) : raw);
  };

  expect(faceStyle().paddingHorizontal).toBe(12);
  expect(faceStyle().paddingStart).toBeUndefined();
  expect(faceStyle().paddingEnd).toBeUndefined();

  rerender(view(true));
  advance(199);
  expect(faceStyle().paddingHorizontal).toBe(12);
  expect(faceStyle().paddingEnd).toBeUndefined();

  await act(async () => { jest.advanceTimersByTime(1); });
  const progressStyle = StyleSheet.flatten(spinner()?.parent?.props.style);
  const footprint = Number(progressStyle.end ?? 0) + Number(progressStyle.width ?? 0);
  expect(faceStyle().paddingEnd).toBeGreaterThan(footprint);
});

it.each(['dark', 'light'] as const)('gives danger ActionButton a destructive outline in %s mode and hides decorative icon', (mode) => {
  const colors = palettes[mode];
  const { rerender } = render(
    <ThemeContext.Provider value={mode}>
      <ActionButton label="Cancel invitation" variant="danger" icon="refresh" onPress={jest.fn()} />
    </ThemeContext.Provider>,
  );
  const faceStyle = StyleSheet.flatten(screen.getByText('Cancel invitation').parent?.props.style);
  expect(faceStyle.borderWidth).toBe(1);
  expect(faceStyle.borderColor).toBe(colors.error);

  const glyph = screen.UNSAFE_getByType(Ionicons);
  expect(glyph.props.accessible).toBe(false);
  expect(glyph.props['aria-hidden']).toBe(true);
  expect(glyph.props.accessibilityElementsHidden).toBe(true);
  expect(glyph.props.importantForAccessibility).toBe('no-hide-descendants');

  rerender(
    <ThemeContext.Provider value={mode}>
      <ActionButton label="Cancel invitation" variant="danger" disabled onPress={jest.fn()} />
    </ThemeContext.Provider>,
  );
  const disabledFace = StyleSheet.flatten(screen.getByText('Cancel invitation').parent?.props.style);
  expect(disabledFace.borderWidth).toBe(1);
  expect(disabledFace.borderColor).toBe(colors.outlineVariant);
});

it('uses tighter symmetric horizontal padding on compact ActionButton and clears DelayedProgress when busy', async () => {
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  const { rerender } = render(<ActionButton label="Scan QR" variant="secondary" compact onPress={jest.fn()} />);
  const idleFace = StyleSheet.flatten(screen.getByText('Scan QR').parent?.props.style);
  expect(idleFace.minHeight).toBe(48);
  expect(idleFace.paddingHorizontal).toBe(16);

  rerender(<ActionButton label="Scan QR" variant="secondary" compact busy onPress={jest.fn()} />);
  await act(async () => { jest.advanceTimersByTime(200); });
  const busyFace = StyleSheet.flatten(screen.getByText('Scan QR').parent?.props.style);
  const progressStyle = StyleSheet.flatten(spinner()?.parent?.props.style);
  const footprint = Number(progressStyle.end ?? 0) + Number(progressStyle.width ?? 0);
  expect(busyFace.paddingHorizontal).toBeGreaterThan(footprint);
});

test('shared useReducedMotion ignores stale in-flight isReduceMotionEnabled results after a live reduceMotionChanged event', async () => {
  jest.useFakeTimers();
  let resolveInitial!: (value: boolean) => void;
  let listener: ((enabled: boolean) => void) | undefined;
  const querySpy = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(
    () => new Promise<boolean>((resolve) => { resolveInitial = resolve; }),
  );
  const subSpy = jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((event: string, cb: (enabled: boolean) => void) => {
    if (event === 'reduceMotionChanged') listener = cb;
    return { remove: jest.fn() };
  }) as unknown as typeof AccessibilityInfo.addEventListener);

  try {
    querySpy.mockClear();
    render(<ActionButton label="Send" busy onPress={jest.fn()} />);
    expect(querySpy).toHaveBeenCalledTimes(1);

    // Live reduceMotionChanged arrives before initial query resolves.
    act(() => { listener?.(true); });
    act(() => { jest.advanceTimersByTime(250); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    expect(screen.UNSAFE_getAllByType(Ionicons).some((n) => n.props.name === 'time-outline')).toBe(true);

    // Stale initial query resolves false later: must NOT overwrite the newer true state.
    await act(async () => { resolveInitial(false); });
    expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
    expect(screen.UNSAFE_getAllByType(Ionicons).some((n) => n.props.name === 'time-outline')).toBe(true);
  } finally {
    querySpy.mockRestore();
    subSpy.mockRestore();
    jest.useRealTimers();
  }
});
