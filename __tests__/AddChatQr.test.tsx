import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AddChatView from '../src/views/AddChatView';
import { CameraView, useCameraPermissions } from 'expo-camera';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TextInput: 'TextInput',
  TouchableOpacity: 'TouchableOpacity',
  Platform: { OS: 'android' },
  StyleSheet: {
    create: (s: unknown) => s,
    flatten: (s: unknown) =>
      Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s,
    absoluteFill: {},
  },
  useColorScheme: () => 'dark',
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
});
