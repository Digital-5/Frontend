import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, useWindowDimensions, type AppStateStatus } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, CameraView, PermissionStatus } from 'expo-camera';
import AddChatView from '../src/views/AddChatView';
import { CONFIRM_BEAT_MS, SCANNER_COOLDOWN_MS } from '../src/components/QrScanner';
import { palettes } from '../src/theme/lucidColors';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  ScrollView: 'ScrollView',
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
  useWindowDimensions: jest.fn(() => ({ width: 384, height: 832, scale: 2, fontScale: 1 })),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0, left: 0, right: 0 })),
}));

let latestCameraProps: any;

jest.mock('expo-camera', () => {
  const React = require('react');
  const MockCameraView = Object.assign(
    (props: any) => {
      latestCameraProps = props;
      return React.createElement('CameraView', props);
    },
    {
      isModernBarcodeScannerAvailable: true,
      onModernBarcodeScanned: jest.fn(() => ({ remove: jest.fn() })),
      launchScanner: jest.fn(async () => {}),
      dismissScanner: jest.fn(async () => {}),
    },
  );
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

describe('AddChatView QR scanning', () => {
  let changeState: (_state: AppStateStatus) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    latestCameraProps = undefined;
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
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 384, height: 832, scale: 2, fontScale: 1 });
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(granted);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValue(granted);
    jest.mocked(Linking.openSettings).mockResolvedValue();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const openScanner = async () => {
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
  };

  const scanValid = async (data: string) => {
    await act(async () => {
      latestCameraProps?.onBarcodeScanned?.({ data });
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(CONFIRM_BEAT_MS);
    });
  };

  test('uses unified custom QrScanner (never Google Code Scanner) and calls onAdd once for burst frames', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await openScanner();
    expect(CameraView.launchScanner).not.toHaveBeenCalled();
    expect(CameraView.onModernBarcodeScanned).not.toHaveBeenCalled();
    expect(latestCameraProps).toBeDefined();
    expect(screen.getByTestId('add-chat-scanner-host')).toBeTruthy();

    await act(async () => {
      latestCameraProps.onBarcodeScanned({ data: 'd5:contact:v1?u=alice99' });
      latestCameraProps.onBarcodeScanned({ data: 'd5:contact:v1?u=bob123' });
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(CONFIRM_BEAT_MS);
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('alice99');
  });

  test('scanning own QR code shows inline error banner without freezing and immediately accepts a valid friend QR', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="MyName" />);

    await openScanner();
    await act(async () => {
      latestCameraProps.onBarcodeScanned({ data: 'd5:contact:v1?u=myname' });
    });

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByTestId('qr-scanner-inline-error')).toHaveTextContent('You cannot start a chat with yourself.');
    // Scanner stays live so user can immediately scan a valid code without reopening.
    expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();

    await scanValid('d5:contact:v1?u=alice99');
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('alice99');
  });

  test('scanning wrong-flow QR shows inline error banner with 1.5s cooldown and allows immediate valid scan', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await openScanner();
    await act(async () => {
      latestCameraProps.onBarcodeScanned({ data: 'd5-transfer:v1:abcdef' });
    });

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('That QR code is not a D5 contact code.');
    expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();

    // Repeated frame of same wrong QR within cooldown does not freeze or crash.
    await act(async () => {
      await jest.advanceTimersByTimeAsync(SCANNER_COOLDOWN_MS - 200);
      latestCameraProps.onBarcodeScanned({ data: 'd5-transfer:v1:abcdef' });
    });
    expect(onAdd).not.toHaveBeenCalled();

    // Different valid contact QR works immediately.
    await scanValid('d5:contact:v1?u=bob123');
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('bob123');
  });

  test('camera permission denied shows in-place recovery with Try again and manual fallback', async () => {
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(denied);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce(denied).mockResolvedValueOnce(granted);
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} />);

    await openScanner();
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('D5 needs camera access to scan a QR code.');
    expect(screen.getByLabelText('Enter username instead')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Try again'));
    });
    expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();
  });

  test('blocked camera permission opens settings and re-checks on AppState resume', async () => {
    jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValueOnce(blocked).mockResolvedValueOnce(granted);
    jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce(blocked);
    render(<AddChatView onClose={jest.fn()} onAdd={jest.fn(async () => {})} />);

    await openScanner();
    expect(screen.getByLabelText('Open settings')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Open settings'));
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);

    act(() => changeState('background'));
    await act(async () => changeState('active'));
    expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();
  });

  test('manual username entry still works without checking camera permissions', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} />);

    fireEvent.changeText(screen.getByTestId('add-chat-username'), '  Charlie42 ');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('charlie42');
    expect(Camera.getCameraPermissionsAsync).not.toHaveBeenCalled();
  });

  test('reports lookup busy state via onBusyChange for manual submit (resolve and reject)', async () => {
    let resolveFirst!: () => void;
    let rejectSecond!: (_err: Error) => void;
    const onAdd = jest.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => new Promise<void>((_r, rej) => { rejectSecond = rej; }));
    const onBusyChange = jest.fn();

    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} onBusyChange={onBusyChange} />);
    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');

    act(() => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onBusyChange).toHaveBeenCalledWith(true);
    expect(screen.getByLabelText('Close')).toHaveProp('disabled', true);

    await act(async () => {
      resolveFirst();
    });
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByLabelText('Close')).toHaveProp('disabled', false);

    act(() => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onBusyChange).toHaveBeenLastCalledWith(true);

    await act(async () => {
      rejectSecond(new Error('User not found'));
    });
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByText('User not found')).toBeTruthy();
    expect(onBusyChange.mock.calls).toEqual([[true], [false], [true], [false]]);
  });

  test('reports lookup busy state via onBusyChange for QR scan', async () => {
    let resolveAdd!: () => void;
    const onAdd = jest.fn(() => new Promise<void>((r) => { resolveAdd = r; }));
    const onBusyChange = jest.fn();

    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" onBusyChange={onBusyChange} />);

    await openScanner();
    await scanValid('d5:contact:v1?u=alice99');
    expect(onBusyChange).toHaveBeenCalledWith(true);

    await act(async () => {
      resolveAdd();
    });
    expect(onBusyChange).toHaveBeenLastCalledWith(false);
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  test('resets onBusyChange to false on unmount while lookup is pending', async () => {
    let resolveAdd!: () => void;
    const onAdd = jest.fn(() => new Promise<void>((r) => { resolveAdd = r; }));
    const onBusyChange = jest.fn();

    const { unmount } = render(
      <AddChatView onClose={jest.fn()} onAdd={onAdd} onBusyChange={onBusyChange} />,
    );
    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');
    act(() => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onBusyChange).toHaveBeenCalledWith(true);

    unmount();
    expect(onBusyChange).toHaveBeenLastCalledWith(false);

    await act(async () => {
      resolveAdd();
    });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  test('avoids double top safe-area inset on iOS pageSheet and applies insets.top + 8 on Android', () => {
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 59, bottom: 34, left: 0, right: 0 });

    (Platform as { OS: string }).OS = 'ios';
    const { rerender } = render(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);
    expect(StyleSheet.flatten(screen.getByTestId('add-chat-container').props.style)).toMatchObject({
      paddingTop: 16,
    });

    (Platform as { OS: string }).OS = 'android';
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 32, bottom: 16, left: 0, right: 0 });
    rerender(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);
    expect(StyleSheet.flatten(screen.getByTestId('add-chat-container').props.style)).toMatchObject({
      paddingTop: 40,
    });
  });

  test('guards handleCreateNewChat with busyRef against same-tick double-taps and submitEditing + press', async () => {
    let resolveFirst!: () => void;
    const onAdd = jest.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { resolveFirst = r; }))
      .mockImplementationOnce(() => Promise.resolve());
    const onBusyChange = jest.fn();

    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} onBusyChange={onBusyChange} />);
    const input = screen.getByTestId('add-chat-username');
    const submit = screen.getByTestId('add-chat-submit');
    fireEvent.changeText(input, 'alice99');

    act(() => {
      fireEvent(input, 'submitEditing');
      fireEvent.press(submit);
      fireEvent.press(submit);
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('alice99');
    expect(onBusyChange.mock.calls).toEqual([[true]]);

    await act(async () => {
      resolveFirst();
    });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  test('guards startScan with busyRef when pressed in the same tick as manual submit', async () => {
    let resolveAdd!: () => void;
    const onAdd = jest.fn(() => new Promise<void>((r) => { resolveAdd = r; }));
    const onBusyChange = jest.fn();

    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} onBusyChange={onBusyChange} />);
    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
    expect(onBusyChange.mock.calls).toEqual([[true]]);

    await act(async () => {
      resolveAdd();
    });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  test('uses KeyboardAvoidingView + ScrollView for manual entry and full-bleed scanner host with bottom dock clear of inset in 640x360 landscape', async () => {
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 12, bottom: 28, left: 0, right: 0 });
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 640, height: 360, scale: 2, fontScale: 1 });

    (Platform as { OS: string }).OS = 'ios';
    const { rerender } = render(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);
    const iosKav = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(iosKav.props.behavior).toBe('padding');

    (Platform as { OS: string }).OS = 'android';
    rerender(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);
    const androidKav = screen.UNSAFE_getByType(KeyboardAvoidingView);
    expect(androidKav.props.behavior).toBeUndefined();

    const scroll = screen.UNSAFE_getByType(ScrollView);
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom).toBeGreaterThanOrEqual(28);

    // Scanner mode renders in full-bleed host with dock inset above bottom safe area.
    await openScanner();
    expect(screen.getByTestId('add-chat-scanner-host')).toBeTruthy();
    const dockStyle = StyleSheet.flatten(screen.getByTestId('qr-scanner-dock').props.style);
    expect(dockStyle.bottom).toBeGreaterThanOrEqual(28 + 20);
    expect(screen.getByTestId('add-chat-scan-cancel')).toBeTruthy();
  });

  test('manual submit rejects ownUsername and shows explicit validation error for invalid usernames', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="MyName" />);

    fireEvent.changeText(screen.getByTestId('add-chat-username'), '@alice99');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'ab');
    await act(async () => {
      fireEvent(screen.getByTestId('add-chat-username'), 'submitEditing');
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();

    fireEvent.changeText(screen.getByTestId('add-chat-username'), '  myname  ');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('You cannot start a chat with yourself.')).toBeTruthy();
  });

  test('preserves username draft when closing scanner via header button or dock cancel', async () => {
    const onClose = jest.fn();
    render(<AddChatView onClose={onClose} onAdd={jest.fn()} />);

    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'draft42');
    await openScanner();
    expect(screen.getByRole('header', { name: 'Scan QR code' })).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Close scanner'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('add-chat-username')).toHaveProp('value', 'draft42');

    await openScanner();
    fireEvent.press(screen.getByTestId('add-chat-scan-cancel'));
    expect(screen.getByTestId('add-chat-username')).toHaveProp('value', 'draft42');
  });

  test('preserves scanned username in input when QR onAdd fails so user can retry without re-scanning', async () => {
    const onAdd = jest.fn()
      .mockRejectedValueOnce(new Error('Server offline'))
      .mockResolvedValueOnce(undefined);
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await openScanner();
    await scanValid('d5:contact:v1?u=alice99');

    expect(screen.getByText('Server offline')).toBeTruthy();
    expect(screen.getByTestId('add-chat-username')).toHaveProp('value', 'alice99');

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(onAdd).toHaveBeenLastCalledWith('alice99');
  });

  test('onAccessibilityEscape closes QR scanner back to manual entry first before calling onClose', async () => {
    const onClose = jest.fn();
    render(<AddChatView onClose={onClose} onAdd={jest.fn()} />);

    await openScanner();
    expect(screen.getByTestId('add-chat-scan-cancel')).toBeTruthy();

    act(() => {
      fireEvent(screen.getByTestId('add-chat-container'), 'accessibilityEscape');
    });
    expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
    expect(screen.getByTestId('add-chat-username')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      fireEvent(screen.getByTestId('add-chat-container'), 'accessibilityEscape');
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('exposes modal/header/button/input a11y semantics, >=44px targets, outline border, primary Start chat without 0.4 busy opacity, and hidden decorative icons', async () => {
    let resolveAdd!: () => void;
    const onAdd = jest.fn(() => new Promise<void>((resolve) => { resolveAdd = resolve; }));
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} />);

    const container = screen.getByTestId('add-chat-container');
    expect(container).toHaveProp('accessibilityViewIsModal', true);
    expect(typeof container.props.onAccessibilityEscape).toBe('function');

    expect(screen.getByRole('header', { name: 'New Chat' })).toBeTruthy();
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    const closeStyle = StyleSheet.flatten(closeBtn.props.style);
    expect(Math.max(closeStyle.width ?? 0, closeStyle.minWidth ?? 0)).toBeGreaterThanOrEqual(48);
    expect(Math.max(closeStyle.height ?? 0, closeStyle.minHeight ?? 0)).toBeGreaterThanOrEqual(48);

    const input = screen.getByLabelText('Username');
    expect(input.props.testID).toBe('add-chat-username');
    const inputStyle = StyleSheet.flatten(input.props.style);
    expect(inputStyle.minHeight).toBeGreaterThanOrEqual(44);
    const inputContainerStyle = StyleSheet.flatten(input.parent!.props.style);
    expect(inputContainerStyle.borderColor).toBe(palettes.dark.outline);

    const submitBtn = screen.getByRole('button', { name: 'Start chat' });
    const submitStyle = StyleSheet.flatten(submitBtn.props.style);
    expect(submitStyle.minHeight).toBeGreaterThanOrEqual(44);
    expect(submitStyle.minWidth).toBeGreaterThanOrEqual(44);
    expect(submitStyle.backgroundColor).toBe(palettes.dark.actionGradientStart);
    expect(submitStyle.opacity).not.toBe(0.4);

    const scanBtn = screen.getByRole('button', { name: 'Scan QR code' });
    const scanStyle = StyleSheet.flatten(scanBtn.props.style);
    expect(scanStyle.minHeight).toBeGreaterThanOrEqual(44);
    expect(scanStyle.minWidth).toBeGreaterThanOrEqual(44);
    expect(scanStyle.backgroundColor).toBe(palettes.dark.surfaceContainerHigh);
    expect(submitStyle.backgroundColor).not.toBe(scanStyle.backgroundColor);

    const icons = screen.UNSAFE_getAllByType('Icon' as any);
    expect(icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of icons) {
      expect(icon).toHaveProp('aria-hidden', true);
      expect(icon).toHaveProp('accessible', false);
      expect(icon).toHaveProp('accessibilityElementsHidden', true);
      expect(icon).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    }

    fireEvent.changeText(input, 'alice99');
    act(() => { fireEvent.press(submitBtn); });
    const busySubmitStyle = StyleSheet.flatten(screen.getByTestId('add-chat-submit').props.style);
    const busyScanStyle = StyleSheet.flatten(screen.getByTestId('add-chat-scan-qr').props.style);
    expect(busySubmitStyle.opacity).toBeUndefined();
    expect(busyScanStyle.opacity).toBeUndefined();
    await act(async () => { resolveAdd(); });
  });
});
