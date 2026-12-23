import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AddChatView from '../src/views/AddChatView';
import { palettes } from '../src/theme/lucidColors';
import { CameraView, useCameraPermissions } from 'expo-camera';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  ScrollView: 'ScrollView',
  Platform: { OS: 'android' },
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
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0, left: 0, right: 0 })),
}));

let latestOnBarcodeScanned: ((_event: { data: string }) => void) | undefined;
let modernScanListener: ((_event: { data: string }) => void) | undefined;

jest.mock('expo-camera', () => {
  const React = require('react');
  const MockCameraView = Object.assign(
    (props: any) => {
      latestOnBarcodeScanned = props.onBarcodeScanned;
      return React.createElement('CameraView', props);
    },
    {
      isModernBarcodeScannerAvailable: false,
      onModernBarcodeScanned: jest.fn((cb: (_event: { data: string }) => void) => {
        modernScanListener = cb;
        return { remove: jest.fn() };
      }),
      launchScanner: jest.fn(async () => {}),
      dismissScanner: jest.fn(async () => {}),
    },
  );
  return {
    CameraView: MockCameraView,
    useCameraPermissions: jest.fn(),
  };
});

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

describe('AddChatView QR scanning', () => {
  const requestPermission = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    latestOnBarcodeScanned = undefined;
    modernScanListener = undefined;
    (CameraView as any).isModernBarcodeScannerAvailable = false;
    (Platform as { OS: string }).OS = 'android';
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 384, height: 832, scale: 2, fontScale: 1 });
    requestPermission.mockResolvedValue({ granted: true });
    jest.mocked(useCameraPermissions).mockReturnValue([
      { granted: true, canAskAgain: true, expires: 'never', status: 'granted' as any },
      requestPermission,
      jest.fn(),
    ]);
  });

  test('valid QR code calls onAdd with parsed username', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    expect(latestOnBarcodeScanned).toBeDefined();

    await act(async () => {
      latestOnBarcodeScanned?.({ data: 'd5:contact:v1?u=alice99' });
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('alice99');
  });

  test('valid QR code via modern barcode scanner calls onAdd', async () => {
    (CameraView as any).isModernBarcodeScannerAvailable = true;
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    expect(CameraView.launchScanner).toHaveBeenCalledWith({ barcodeTypes: ['qr'] });

    await act(async () => {
      modernScanListener?.({ data: 'd5:contact:v1?u=bob123' });
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('bob123');
  });

  test('scanning own QR code shows error and does not call onAdd', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="MyName" />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });

    await act(async () => {
      latestOnBarcodeScanned?.({ data: 'd5:contact:v1?u=myname' });
    });

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('You cannot start a chat with yourself.')).toBeTruthy();
  });

  test('scanning invalid QR code shows error and does not call onAdd', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });

    await act(async () => {
      latestOnBarcodeScanned?.({ data: 'd5-transfer:v1:abcdef' });
    });

    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('That QR code is not a D5 contact code.')).toBeTruthy();
  });

  test('camera permission denied shows fallback error', async () => {
    requestPermission.mockResolvedValue({ granted: false });
    jest.mocked(useCameraPermissions).mockReturnValue([
      { granted: false, canAskAgain: true, expires: 'never', status: 'denied' as any },
      requestPermission,
      jest.fn(),
    ]);
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });

    expect(onAdd).not.toHaveBeenCalled();
    expect(
      screen.getByText('Camera access was denied. Allow camera access in device settings or enter the username manually.'),
    ).toBeTruthy();
  });

  test('manual username entry still works', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} />);

    fireEvent.changeText(screen.getByTestId('add-chat-username'), '  Charlie42 ');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('charlie42');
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

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    act(() => {
      latestOnBarcodeScanned?.({ data: 'd5:contact:v1?u=alice99' });
    });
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

    // Late resolution after unmount must not duplicate busy=false calls or crash.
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

    // Two same-tick invocations inside one act() before React re-renders stale `busy` state.
    act(() => {
      fireEvent(input, 'submitEditing');
      fireEvent.press(submit);
      fireEvent.press(submit);
    });

    // Flush microtasks so an unguarded second call would settle and prematurely call onBusyChange(false).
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

  test('guards onScanned with busyRef against concurrent QR callback while manual submit is busy', async () => {
    (CameraView as any).isModernBarcodeScannerAvailable = true;
    let resolveManual!: () => void;
    const onAdd = jest.fn()
      .mockImplementationOnce(() => new Promise<void>((r) => { resolveManual = r; }))
      .mockImplementationOnce(() => Promise.resolve());
    const onBusyChange = jest.fn();

    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" onBusyChange={onBusyChange} />);

    // Register modern scan listener, then start manual submit and fire QR callback concurrently.
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    expect(modernScanListener).toBeDefined();

    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
      modernScanListener?.({ data: 'd5:contact:v1?u=bob123' });
    });

    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith('alice99');
    expect(onBusyChange.mock.calls).toEqual([[true]]);

    await act(async () => {
      resolveManual();
    });
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
  });

  test('wraps content in KeyboardAvoidingView and ScrollView with safe-area bottom padding so scanner Cancel stays reachable in 640x360 landscape', async () => {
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

    // Enter scanner mode and verify ScrollView wraps Cancel with bottom safe-area inset padding.
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    const scroll = screen.UNSAFE_getByType(ScrollView);
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
    const contentStyle = StyleSheet.flatten(scroll.props.contentContainerStyle);
    expect(contentStyle.paddingBottom).toBeGreaterThanOrEqual(28);
    expect(scroll.findByProps({ testID: 'add-chat-scan-cancel' })).toBeTruthy();
  });

  test('manual submit rejects ownUsername and shows explicit validation error for invalid usernames instead of failing silently', async () => {
    const onAdd = jest.fn(async () => {});
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="MyName" />);

    // Invalid username with leading @ via Start chat tap.
    fireEvent.changeText(screen.getByTestId('add-chat-username'), '@alice99');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();

    // Too short username via keyboard Return (submitEditing).
    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'ab');
    await act(async () => {
      fireEvent(screen.getByTestId('add-chat-username'), 'submitEditing');
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();

    // Own username (case-insensitive) shows exact self-chat error matching QR scan.
    fireEvent.changeText(screen.getByTestId('add-chat-username'), '  myname  ');
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('You cannot start a chat with yourself.')).toBeTruthy();
  });

  test('startScan guards double-taps, catches requestPermission rejection, and never falls through to CameraView when launchScanner rejects', async () => {
    let rejectPermission!: (err: Error) => void;
    requestPermission.mockImplementationOnce(
      () => new Promise((_res, rej) => { rejectPermission = rej; }),
    );
    jest.mocked(useCameraPermissions).mockReturnValue([
      { granted: false, canAskAgain: true, expires: 'never', status: 'denied' as any },
      requestPermission,
      jest.fn(),
    ]);

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const { unmount } = render(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);

      // Same-tick double-tap while requestPermission is pending must only invoke requestPermission once.
      act(() => {
        const btn = screen.getByTestId('add-chat-scan-qr');
        fireEvent.press(btn);
        fireEvent.press(btn);
      });
      expect(requestPermission).toHaveBeenCalledTimes(1);

      await act(async () => { rejectPermission(new Error('permission dialog failed')); });
      await act(async () => { await Promise.resolve(); });
      expect(unhandled).toEqual([]);
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
      unmount();

      // Modern scanner failure/cancel must clean up nativeScan and NOT fall through to requestPermission or CameraView.
      requestPermission.mockClear();
      (CameraView as any).isModernBarcodeScannerAvailable = true;
      const removeListener = jest.fn();
      jest.mocked(CameraView.onModernBarcodeScanned).mockReturnValueOnce({ remove: removeListener } as any);
      jest.mocked(CameraView.launchScanner).mockRejectedValueOnce(new Error('scanner cancelled'));

      render(<AddChatView onClose={jest.fn()} onAdd={jest.fn()} />);
      await act(async () => {
        fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
      });
      expect(removeListener).toHaveBeenCalledTimes(1);
      expect(requestPermission).not.toHaveBeenCalled();
      expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
      expect(latestOnBarcodeScanned).toBeUndefined();
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('preserves scanned username in input when QR onAdd fails so user can retry without re-scanning', async () => {
    const onAdd = jest.fn()
      .mockRejectedValueOnce(new Error('Server offline'))
      .mockResolvedValueOnce(undefined);
    render(<AddChatView onClose={jest.fn()} onAdd={onAdd} ownUsername="myname" />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    await act(async () => {
      latestOnBarcodeScanned?.({ data: 'd5:contact:v1?u=alice99' });
    });

    expect(screen.getByText('Server offline')).toBeTruthy();
    expect(screen.getByTestId('add-chat-username')).toHaveProp('value', 'alice99');

    // Retrying directly via Start chat works without re-scanning.
    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(onAdd).toHaveBeenLastCalledWith('alice99');
  });

  test('onAccessibilityEscape closes QR scanner back to manual entry first before calling onClose', async () => {
    const onClose = jest.fn();
    render(<AddChatView onClose={onClose} onAdd={jest.fn()} />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    expect(screen.getByTestId('add-chat-scan-cancel')).toBeTruthy();

    // First escape exits scanner mode back to manual entry without closing modal.
    act(() => {
      fireEvent(screen.getByTestId('add-chat-container'), 'accessibilityEscape');
    });
    expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
    expect(screen.getByTestId('add-chat-username')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();

    // Second escape closes the modal.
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
    expect(Math.max(closeStyle.width ?? 0, closeStyle.minWidth ?? 0)).toBeGreaterThanOrEqual(44);
    expect(Math.max(closeStyle.height ?? 0, closeStyle.minHeight ?? 0)).toBeGreaterThanOrEqual(44);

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

    // Decorative icons must be hidden on both web and native.
    const icons = screen.UNSAFE_getAllByType('Icon' as any);
    expect(icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of icons) {
      expect(icon).toHaveProp('aria-hidden', true);
      expect(icon).toHaveProp('accessible', false);
      expect(icon).toHaveProp('accessibilityElementsHidden', true);
      expect(icon).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    }

    // Enter busy state: no opacity: 0.4 on busy submit or scan buttons.
    fireEvent.changeText(input, 'alice99');
    act(() => { fireEvent.press(submitBtn); });
    const busySubmitStyle = StyleSheet.flatten(screen.getByTestId('add-chat-submit').props.style);
    const busyScanStyle = StyleSheet.flatten(screen.getByTestId('add-chat-scan-qr').props.style);
    expect(busySubmitStyle.opacity).toBeUndefined();
    expect(busyScanStyle.opacity).toBeUndefined();
    await act(async () => { resolveAdd(); });
  });
});
