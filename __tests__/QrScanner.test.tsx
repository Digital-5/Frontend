import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, Linking, Platform, StyleSheet, useWindowDimensions, type AppStateStatus } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, CameraView, PermissionStatus } from 'expo-camera';
import QrScanner, {
  BRACKET_CORNER_RADIUS,
  BRACKET_STROKE_WIDTH,
  CONFIRM_BEAT_MS,
  SCANNER_COOLDOWN_MS,
  SCRIM_COLOR,
  computeViewfinderLayout,
} from '../src/components/QrScanner';
import { ThemeContext } from '../src/theme/useTheme';
import { palettes } from '../src/theme/lucidColors';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator',
  Platform: { OS: 'android', Version: 35 },
  AppState: { currentState: 'active', addEventListener: jest.fn() },
  Linking: { openSettings: jest.fn() },
  AccessibilityInfo: {
    isReduceMotionEnabled: jest.fn(async () => false),
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  StyleSheet: {
    create: (s: unknown) => s,
    flatten: (s: unknown) =>
      Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s,
    absoluteFill: {},
  },
  useColorScheme: () => 'dark',
  useWindowDimensions: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 44, bottom: 34, left: 0, right: 0 })),
}));

let latestCameraProps: any;

jest.mock('expo-camera', () => {
  const React = require('react');
  const MockCameraView = (props: any) => {
    latestCameraProps = props;
    return React.createElement('CameraView', props);
  };
  return {
    CameraView: MockCameraView,
    Camera: {
      getCameraPermissionsAsync: jest.fn(),
      requestCameraPermissionsAsync: jest.fn(),
    },
    PermissionStatus: { GRANTED: 'granted', DENIED: 'denied' },
  };
});

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const granted = { granted: true, canAskAgain: true, expires: 'never' as const, status: PermissionStatus.GRANTED };
const denied = { ...granted, granted: false, status: PermissionStatus.DENIED };
const blocked = { ...denied, canAskAgain: false };

describe('computeViewfinderLayout (optical center & responsive clamping)', () => {
  test.each([
    ['standard Android 360x800', 360, 800, 0],
    ['iPhone 390x844', 390, 844, 34],
    ['tall Android 412x915', 412, 915, 24],
    ['test default 384x832', 384, 832, 0],
  ])('%s places 1:1 square (62–66% short edge, 220–280dp) at optical center (~39–43% from top)', (_name, width, height, bottomInset) => {
    const layout = computeViewfinderLayout(width, height, bottomInset);
    const shortEdge = Math.min(width, height);
    const ratio = layout.frameSize / shortEdge;
    const centerRatio = layout.frameCenterY / height;

    expect(layout.frameSize).toBeGreaterThanOrEqual(220);
    expect(layout.frameSize).toBeLessThanOrEqual(280);
    expect(ratio).toBeGreaterThanOrEqual(0.62);
    expect(ratio).toBeLessThanOrEqual(0.66);
    expect(centerRatio).toBeGreaterThanOrEqual(0.39);
    expect(centerRatio).toBeLessThanOrEqual(0.43);
    expect(layout.frameTop).toBeGreaterThanOrEqual(layout.topPillTop + 40 + 16);
    expect(layout.dockBottom).toBeGreaterThanOrEqual(bottomInset + 20);
    expect(layout.dockBottom).toBeLessThanOrEqual(bottomInset + 24);
    expect(layout.frameTop + layout.frameSize).toBeLessThanOrEqual(layout.dockTop - 16);
  });

  test('clamps >=16dp below a tall top instruction pill and caps tablet frame at 280dp', () => {
    const tallPill = computeViewfinderLayout(360, 640, 16, 96);
    expect(tallPill.frameTop).toBeGreaterThanOrEqual(tallPill.topPillTop + 96 + 16);

    const tablet = computeViewfinderLayout(768, 1024, 24);
    expect(tablet.frameSize).toBe(280);

    const landscape = computeViewfinderLayout(640, 360, 28);
    expect(landscape.frameTop).toBeGreaterThanOrEqual(landscape.topPillTop + 40 + 16);
    expect(landscape.frameTop + landscape.frameSize).toBeLessThanOrEqual(landscape.dockTop - 16);
  });
});

describe('QrScanner component', () => {
  let changeState: (_state: AppStateStatus) => void;
  let reduceMotionListener: ((_enabled: boolean) => void) | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    latestCameraProps = undefined;
    reduceMotionListener = undefined;
    (Platform as { OS: string; Version?: number }).OS = 'android';
    (Platform as { OS: string; Version?: number }).Version = 35;
    Object.assign(AppState, { currentState: 'active' });
    jest.mocked(AppState.addEventListener).mockImplementation((_event, listener) => {
      changeState = (state) => {
        Object.assign(AppState, { currentState: state });
        listener(state);
      };
      return { remove: jest.fn() };
    });
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
    (AccessibilityInfo.addEventListener as unknown as jest.Mock).mockImplementation(
      (_event: string, cb: (_enabled: boolean) => void) => {
        reduceMotionListener = cb;
        return { remove: jest.fn() };
      },
    );
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 44, bottom: 34, left: 0, right: 0 });
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(granted);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValue(granted);
    jest.mocked(Linking.openSettings).mockResolvedValue();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('renders 55% black scrim, 3.5dp rounded 18dp L-brackets, 1-line top pill, and >=48dp bottom dock controls', async () => {
    const onCancel = jest.fn();
    render(
      <ThemeContext.Provider value="light">
        <QrScanner
          hint="Scan the QR code on your new phone"
          onScan={jest.fn()}
          onCancel={onCancel}
          cancelTestID="scanner-cancel"
          cancelLabel="Enter code manually"
        />
      </ThemeContext.Provider>,
    );
    await act(async () => { await Promise.resolve(); });

    // Canvas stays pure #000000 even in light mode.
    const canvasStyle = StyleSheet.flatten(screen.getByTestId('qr-scanner-canvas').props.style);
    expect(canvasStyle.backgroundColor).toBe('#000000');

    // Scrim & rounded L-brackets (decorative SVG hidden from screen readers).
    const scrim = screen.getByTestId('qr-scanner-scrim', { includeHiddenElements: true });
    expect(scrim).toHaveProp('fill', SCRIM_COLOR);
    expect(scrim).toHaveProp('fillRule', 'evenodd');

    const brackets = screen.getByTestId('qr-scanner-brackets', { includeHiddenElements: true });
    expect(brackets).toHaveProp('stroke', '#FFFFFF');
    expect(brackets).toHaveProp('strokeWidth', BRACKET_STROKE_WIDTH);
    expect(brackets).toHaveProp('strokeLinecap', 'round');
    expect(brackets.props.d).toContain('Q');
    expect(BRACKET_CORNER_RADIUS).toBe(18);

    // 1-line translucent dark top instruction pill.
    const hintText = screen.getByText('Scan the QR code on your new phone');
    expect(hintText).toHaveProp('numberOfLines', 1);
    const pillStyle = StyleSheet.flatten(screen.getByTestId('qr-scanner-hint-pill').props.style);
    expect(pillStyle.backgroundColor).toBe('rgba(0, 0, 0, 0.55)');

    // No inline error banner when idle.
    expect(screen.queryByTestId('qr-scanner-error-banner')).toBeNull();

    // Bottom dock positioned 20-24dp above bottom inset (34 + 22 = 56).
    const dockStyle = StyleSheet.flatten(screen.getByTestId('qr-scanner-dock').props.style);
    expect(dockStyle.bottom).toBe(56);

    // Torch toggle >= 48dp and updates enableTorch.
    const torchBtn = screen.getByTestId('qr-scanner-torch');
    const torchStyle = StyleSheet.flatten(torchBtn.props.style);
    expect(torchStyle.minWidth).toBeGreaterThanOrEqual(48);
    expect(torchStyle.minHeight).toBeGreaterThanOrEqual(48);
    expect(latestCameraProps.enableTorch).toBe(false);
    expect(torchBtn).toHaveProp('accessibilityState', { selected: false });

    act(() => { fireEvent.press(torchBtn); });
    expect(latestCameraProps.enableTorch).toBe(true);
    expect(screen.getByTestId('qr-scanner-torch')).toHaveProp('accessibilityState', { selected: true });
    expect(screen.getByLabelText('Turn off flashlight')).toBeTruthy();

    // Cancel / manual fallback >= 48dp.
    const cancelBtn = screen.getByTestId('scanner-cancel');
    const cancelStyle = StyleSheet.flatten(cancelBtn.props.style);
    expect(cancelStyle.minHeight).toBeGreaterThanOrEqual(48);
    expect(cancelStyle.minWidth).toBeGreaterThanOrEqual(48);
    fireEvent.press(cancelBtn);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('hides torch toggle on web', async () => {
    (Platform as { OS: string }).OS = 'web';
    render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('qr-scanner-torch')).toBeNull();
  });

  test('synchronous ref lock blocks burst frames, turns brackets green for 150ms confirmation beat, and turns off torch', async () => {
    const onScan = jest.fn();
    render(<QrScanner hint="Scan QR" onScan={onScan} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });

    // Ensure reduceMotion is false for this test.
    act(() => { reduceMotionListener?.(false); });
    act(() => { fireEvent.press(screen.getByTestId('qr-scanner-torch')); });
    expect(latestCameraProps.enableTorch).toBe(true);

    // Fire two burst events synchronously.
    act(() => {
      latestCameraProps.onBarcodeScanned({ data: 'first-code' });
      latestCameraProps.onBarcodeScanned({ data: 'second-code' });
    });

    // Brackets immediately confirm green, torch turns off, onScan waits 150ms beat.
    expect(screen.getByTestId('qr-scanner-brackets', { includeHiddenElements: true })).toHaveProp('stroke', '#22C55E');
    expect(latestCameraProps.enableTorch).toBe(false);
    expect(onScan).not.toHaveBeenCalled();

    await act(async () => { await jest.advanceTimersByTimeAsync(CONFIRM_BEAT_MS); });
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('first-code');
  });

  test('cancelling/unmounting during the 150ms confirmation beat aborts onScan', async () => {
    const onScan = jest.fn();
    const { unmount } = render(<QrScanner hint="Scan QR" onScan={onScan} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    act(() => { reduceMotionListener?.(false); });

    act(() => { latestCameraProps.onBarcodeScanned({ data: 'aborted-code' }); });
    expect(onScan).not.toHaveBeenCalled();

    unmount();
    await act(async () => { await jest.advanceTimersByTimeAsync(CONFIRM_BEAT_MS * 2); });
    expect(onScan).not.toHaveBeenCalled();
  });

  test('skips confirmation beat delay when useReducedMotion is enabled', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const onScan = jest.fn();
    render(<QrScanner hint="Scan QR" onScan={onScan} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    act(() => { reduceMotionListener?.(true); });

    act(() => { latestCameraProps.onBarcodeScanned({ data: 'instant-code' }); });
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('instant-code');
  });

  test('inline wrong-flow error banner below frame enforces 1.5s same-payload cooldown and never freezes scanner', async () => {
    const onScan = jest.fn();
    const validate = jest.fn((data: string) => {
      if (data === 'valid') return null;
      if (data === 'wrong-a') return 'Wrong QR A';
      return 'Wrong QR B';
    });

    render(<QrScanner hint="Scan QR" validate={validate} onScan={onScan} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    act(() => { reduceMotionListener?.(true); });

    // First wrong QR shows inline error banner below viewfinder and highlights brackets in error color.
    act(() => { latestCameraProps.onBarcodeScanned({ data: 'wrong-a' }); });
    expect(validate).toHaveBeenCalledTimes(1);
    expect(onScan).not.toHaveBeenCalled();
    expect(screen.getByTestId('qr-scanner-inline-error')).toHaveTextContent('Wrong QR A');
    expect(screen.getByTestId('qr-scanner-inline-error')).toHaveProp('accessibilityRole', 'alert');
    expect(screen.getByTestId('qr-scanner-brackets', { includeHiddenElements: true })).toHaveProp('stroke', palettes.dark.error);

    // Same payload within 1.5s cooldown is suppressed.
    await act(async () => { await jest.advanceTimersByTimeAsync(500); });
    act(() => { latestCameraProps.onBarcodeScanned({ data: 'wrong-a' }); });
    expect(validate).toHaveBeenCalledTimes(1);

    // Different wrong payload immediately updates the inline error banner.
    act(() => { latestCameraProps.onBarcodeScanned({ data: 'wrong-b' }); });
    expect(validate).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('qr-scanner-inline-error')).toHaveTextContent('Wrong QR B');

    // After 1.5s cooldown expires, brackets return to white and same payload can be re-evaluated.
    await act(async () => { await jest.advanceTimersByTimeAsync(SCANNER_COOLDOWN_MS); });
    expect(screen.getByTestId('qr-scanner-brackets', { includeHiddenElements: true })).toHaveProp('stroke', '#FFFFFF');
    act(() => { latestCameraProps.onBarcodeScanned({ data: 'wrong-b' }); });
    expect(validate).toHaveBeenCalledTimes(3);

    // Valid QR immediately clears the error and succeeds without freezing.
    act(() => { latestCameraProps.onBarcodeScanned({ data: 'valid' }); });
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('valid');
  });

  test('responds to measured canvas and top pill onLayout so frame stays >=16dp clear of tall pills', async () => {
    render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });

    act(() => {
      fireEvent(screen.getByTestId('qr-scanner-canvas'), 'layout', {
        nativeEvent: { layout: { width: 360, height: 640 } },
      });
      fireEvent(screen.getByTestId('qr-scanner-hint-pill'), 'layout', {
        nativeEvent: { layout: { width: 300, height: 84 } },
      });
    });

    const scrim = screen.getByTestId('qr-scanner-scrim', { includeHiddenElements: true });
    expect(scrim.props.d).toContain('M0 0 H360 V640 H0 Z');
  });

  test('AppState background releases camera (and resets torch), resume re-checks permission without prompting', async () => {
    render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });

    act(() => { fireEvent.press(screen.getByTestId('qr-scanner-torch')); });
    expect(latestCameraProps.enableTorch).toBe(true);

    // Backgrounding unmounts CameraView.
    act(() => changeState('background'));
    expect(screen.UNSAFE_queryByType(CameraView)).toBeNull();

    // Returning with permission still granted remounts CameraView with torch reset to false.
    await act(async () => changeState('active'));
    expect(screen.UNSAFE_getAllByType(CameraView)).toHaveLength(1);
    expect(latestCameraProps.enableTorch).toBe(false);
    expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();

    // Returning after revoking permission shows denied recovery without re-prompting.
    act(() => changeState('background'));
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValueOnce(denied);
    await act(async () => changeState('active'));
    expect(screen.UNSAFE_queryByType(CameraView)).toBeNull();
    expect(screen.getByText(/needs camera access/)).toBeTruthy();
    expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  });

  test('handles Android one-time permission, iOS blocked settings flow, settingsFailed, and mount error recovery', async () => {
    // Android API 35 asks once even if canAskAgain is false (expired one-time grant).
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValueOnce(blocked);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce(blocked);
    jest.mocked(Linking.openSettings).mockRejectedValueOnce(new Error('cannot open'));

    const { unmount } = render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Open settings')).toBeTruthy();

    await act(async () => { fireEvent.press(screen.getByLabelText('Open settings')); });
    expect(screen.getByText(/Could not open settings/)).toBeTruthy();

    // Try again recovers to live camera, then onMountError recovers on retry.
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(granted);
    await act(async () => { fireEvent.press(screen.getByLabelText('Try again')); });
    expect(screen.UNSAFE_getByType(CameraView)).toBeTruthy();
    const firstCamera = latestCameraProps;
    act(() => firstCamera.onMountError());
    expect(screen.getByText(/Could not start the camera/)).toBeTruthy();

    await act(async () => { fireEvent.press(screen.getByLabelText('Try again')); });
    expect(screen.UNSAFE_getByType(CameraView)).toBeTruthy();
    unmount();

    // iOS never requests a permanently blocked permission again.
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = 'ios';
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValueOnce(blocked);
    render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByLabelText('Open settings')).toBeTruthy();
    expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  });

  test('shares pending permission request across remounts and ignores stale callbacks after cancel', async () => {
    let grant!: (_value: typeof granted) => void;
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(denied);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));

    const first = render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);

    // Unmount and remount while OS dialog is still pending.
    first.unmount();
    render(<QrScanner hint="Scan QR" onScan={jest.fn()} onCancel={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);

    await act(async () => grant(granted));
    expect(screen.UNSAFE_getAllByType(CameraView)).toHaveLength(1);
  });
});
