import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Keyboard, Platform, StyleSheet } from 'react-native';
import { PhotoPreviewModal } from '../src/components/PhotoPreviewModal';
import { DELIVERY_DENIED_HINT, DeliveryDeniedError } from '../src/service/DeliveryDenied';
import { MAX_PHOTO_CAPTION_LENGTH } from '../src/service/PhotoProtocol';

let lastModalProps: any = null;
const keyboardListeners: Record<string, Set<(event?: any) => void>> = {};
const mockReduceMotionListeners = new Set<(enabled: boolean) => void>();
const mockIsReduceMotionEnabled = jest.fn<Promise<boolean>, []>(() => new Promise(() => {}));

jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    TextInput: 'TextInput',
    Pressable: 'Pressable',
    TouchableOpacity: 'TouchableOpacity',
    ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    Modal: (props: any) => {
      lastModalProps = props;
      return props.visible ? React.createElement(React.Fragment, {}, props.children) : null;
    },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) =>
        [s]
          .flat(Infinity)
          .filter(Boolean)
          .reduce((acc: Record<string, unknown>, item) => ({ ...acc, ...(item as object) }), {}),
    },
    Platform: { OS: 'ios' },
    Alert: { alert: jest.fn() },
    Keyboard: {
      metrics: () => null,
      addListener: (event: string, listener: (e?: any) => void) => {
        (keyboardListeners[event] ??= new Set()).add(listener);
        return { remove: () => keyboardListeners[event]?.delete(listener) };
      },
    },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => mockIsReduceMotionEnabled(),
      addEventListener: (event: string, listener: (enabled: boolean) => void) => {
        if (event === 'reduceMotionChanged') mockReduceMotionListeners.add(listener);
        return { remove: () => mockReduceMotionListeners.delete(listener) };
      },
    },
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    useColorScheme: () => 'dark',
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));

jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const SAMPLE_BASE64 = '/9j/4AAQSkZJRg==';
const emitKeyboard = (event: string, payload?: any) =>
  act(() => keyboardListeners[event]?.forEach((listener) => listener(payload)));

beforeEach(() => {
  jest.clearAllMocks();
  lastModalProps = null;
  Object.keys(keyboardListeners).forEach((k) => delete keyboardListeners[k]);
  Platform.OS = 'ios';
  mockIsReduceMotionEnabled.mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
  act(() => {
    mockReduceMotionListeners.forEach((listener) => listener(false));
  });
});

describe('PhotoPreviewModal', () => {
  test('renders nothing when visible is false or base64 is null', () => {
    const { toJSON, rerender } = render(
      <PhotoPreviewModal
        visible={false}
        base64={SAMPLE_BASE64}
        onClose={jest.fn()}
        onSend={jest.fn()}
      />,
    );
    expect(toJSON()).toBeNull();
    expect(screen.UNSAFE_queryByType('KeyboardAvoidingView' as any)).toBeNull();

    rerender(
      <PhotoPreviewModal
        visible
        base64={null}
        onClose={jest.fn()}
        onSend={jest.fn()}
      />,
    );
    expect(toJSON()).toBeNull();
  });

  test('displays preview image and header, and Cancel / escape / requestClose call onClose without sending', () => {
    const onClose = jest.fn();
    const onSend = jest.fn();
    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );

    expect(screen.getByText('Preview')).toBeTruthy();
    expect(screen.getByLabelText('Selected photo preview').props.source.uri).toBe(
      `data:image/jpeg;base64,${SAMPLE_BASE64}`,
    );

    fireEvent.press(screen.getByLabelText('Cancel photo'));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent(screen.getByLabelText('Selected photo preview'), 'accessibilityEscape');
    expect(onClose).toHaveBeenCalledTimes(2);

    act(() => { lastModalProps?.onRequestClose?.(); });
    expect(onClose).toHaveBeenCalledTimes(3);
    expect(onSend).not.toHaveBeenCalled();
  });

  test('sends captionless photo without passing a caption arg when empty or whitespace-only', async () => {
    const onClose = jest.fn();
    const onSend = jest.fn().mockResolvedValue(undefined);
    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Photo caption'), '   \n  ');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send photo'));
    });

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('sends trimmed multiline caption and resets caption when reopened', async () => {
    const onClose = jest.fn();
    const onSend = jest.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );

    const input = screen.getByLabelText('Photo caption');
    expect(input.props.multiline).toBe(true);
    expect(input.props.maxLength).toBeUndefined();
    expect(input.props.placeholder).toBe('Add a caption…');

    fireEvent.changeText(input, '  Line one\nLine two  ');
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send photo'));
    });

    expect(onSend).toHaveBeenCalledWith('Line one\nLine two');
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <PhotoPreviewModal
        visible={false}
        base64={null}
        onClose={onClose}
        onSend={onSend}
      />,
    );
    rerender(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );
    expect(screen.getByLabelText('Photo caption').props.value).toBe('');
  });

  test('locks against double sends and blocks close while sending', async () => {
    let finishSend!: () => void;
    const onSend = jest.fn(() => new Promise<void>((resolve) => { finishSend = resolve; }));
    const onClose = jest.fn();

    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );

    const sendBtn = () => screen.getByLabelText('Send photo');
    const cancelBtn = () => screen.getByLabelText('Cancel photo');

    fireEvent.press(sendBtn());
    fireEvent.press(sendBtn());
    expect(onSend).toHaveBeenCalledTimes(1);

    expect(sendBtn().props.disabled).toBe(true);
    expect(sendBtn().props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(sendBtn().props['aria-busy']).toBe(true);
    expect(cancelBtn().props.disabled).toBe(true);
    expect(screen.getByLabelText('Photo caption').props.editable).toBe(false);

    fireEvent.press(cancelBtn());
    fireEvent(screen.getByLabelText('Selected photo preview'), 'accessibilityEscape');
    act(() => { lastModalProps?.onRequestClose?.(); });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { finishSend(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('shows static aria-hidden time-outline icon instead of ActivityIndicator when reduced motion is enabled', async () => {
    mockIsReduceMotionEnabled.mockResolvedValue(true);
    let finishSend!: () => void;
    const onSend = jest.fn(() => new Promise<void>((resolve) => { finishSend = resolve; }));

    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={jest.fn()}
        onSend={onSend}
      />,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.press(screen.getByLabelText('Send photo'));
    expect(screen.UNSAFE_queryByType('ActivityIndicator' as any)).toBeNull();
    const fallbackIcon = screen.UNSAFE_getByProps({ name: 'time-outline' });
    expect(fallbackIcon.props['aria-hidden']).toBe(true);
    expect(fallbackIcon.props.accessible).toBe(false);
    expect(fallbackIcon.props.accessibilityElementsHidden).toBe(true);
    expect(fallbackIcon.props.importantForAccessibility).toBe('no-hide-descendants');

    await act(async () => { finishSend(); });
  });

  test('shows progressive counter at 80% when focused, alerts when over limit, and disables Send', async () => {
    const onSend = jest.fn().mockResolvedValue(undefined);
    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={jest.fn()}
        onSend={onSend}
      />,
    );

    const input = screen.getByLabelText('Photo caption');
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'a'.repeat(Math.ceil(MAX_PHOTO_CAPTION_LENGTH * 0.8) - 1));
    expect(screen.queryByTestId('photo-caption-counter')).toBeNull();

    fireEvent.changeText(input, 'a'.repeat(Math.ceil(MAX_PHOTO_CAPTION_LENGTH * 0.8)));
    expect(screen.getByTestId('photo-caption-counter')).toBeTruthy();
    expect(screen.getByLabelText('Send photo').props.disabled).toBe(false);

    fireEvent.changeText(input, 'a'.repeat(MAX_PHOTO_CAPTION_LENGTH + 1));
    const alert = screen.getByRole('alert');
    expect(alert.props.children).toBe(`Caption must be ${MAX_PHOTO_CAPTION_LENGTH} characters or less.`);
    expect(screen.getByTestId('photo-caption-counter').props.children).toBe('-1');
    expect(screen.getByLabelText('Send photo').props.disabled).toBe(true);

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send photo'));
    });
    expect(onSend).not.toHaveBeenCalled();
  });

  test('keeps modal and caption open on send error and alerts safely on native and web', async () => {
    const onClose = jest.fn();
    const onSend = jest.fn()
      .mockRejectedValueOnce(new DeliveryDeniedError())
      .mockRejectedValueOnce(new Error('secret/internal/path.jpg'));

    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={onClose}
        onSend={onSend}
      />,
    );

    const input = screen.getByLabelText('Photo caption');
    fireEvent.changeText(input, 'Keep my caption');

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send photo'));
    });
    expect(Alert.alert).toHaveBeenCalledWith('Photo', DELIVERY_DENIED_HINT);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Photo caption').props.value).toBe('Keep my caption');

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Send photo'));
    });
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Photo',
      'Could not send this photo. Try again or choose another still image.',
    );
    expect(JSON.stringify(jest.mocked(Alert.alert).mock.calls)).not.toContain('secret/internal/path.jpg');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Photo caption').props.value).toBe('Keep my caption');

    // Web uses window.alert since RN Web Alert is a no-op.
    const prevOS = Platform.OS;
    const webAlert = jest.fn();
    Platform.OS = 'web';
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { alert: webAlert } });
    onSend.mockRejectedValueOnce(new Error('private/web.jpg'));
    try {
      await act(async () => {
        fireEvent.press(screen.getByLabelText('Send photo'));
      });
      expect(webAlert).toHaveBeenCalledWith(
        'Could not send this photo. Try again or choose another still image.',
      );
      expect(webAlert.mock.calls.flat().join(' ')).not.toContain('private/web.jpg');
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Photo caption').props.value).toBe('Keep my caption');
    } finally {
      Platform.OS = prevOS;
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('hides decorative icons from the accessibility tree and disables Send when disabled prop is true', () => {
    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        disabled
        onClose={jest.fn()}
        onSend={jest.fn()}
      />,
    );

    expect(screen.getByLabelText('Send photo').props.disabled).toBe(true);
    const icons = screen.UNSAFE_getAllByType('Ionicons' as any);
    expect(icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of icons) {
      expect(icon.props['aria-hidden']).toBe(true);
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    }
  });

  test('adjusts bottom padding for Android keyboard height and resets on hide', () => {
    Platform.OS = 'android';
    const addListenerSpy = jest.spyOn(Keyboard, 'addListener');
    render(
      <PhotoPreviewModal
        visible
        base64={SAMPLE_BASE64}
        onClose={jest.fn()}
        onSend={jest.fn()}
      />,
    );

    expect(addListenerSpy).toHaveBeenCalledWith('keyboardDidShow', expect.any(Function));
    expect(addListenerSpy).toHaveBeenCalledWith('keyboardDidHide', expect.any(Function));
    expect(screen.UNSAFE_getByType('KeyboardAvoidingView' as any).props.enabled).toBe(false);

    const composerOf = () => screen.getByLabelText('Photo caption').parent!.parent!;
    expect(StyleSheet.flatten(composerOf().props.style).paddingBottom).toBe(34 + 12);

    emitKeyboard('keyboardDidShow', { endCoordinates: { height: 280 } });
    expect(StyleSheet.flatten(composerOf().props.style).paddingBottom).toBe(288);

    emitKeyboard('keyboardDidHide');
    expect(StyleSheet.flatten(composerOf().props.style).paddingBottom).toBe(34 + 12);
  });
});
