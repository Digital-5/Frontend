import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Platform, StyleSheet } from 'react-native';
import { PhotoBubble } from '../src/components/PhotoBubble';
import { PhotoViewerModal } from '../src/components/PhotoViewerModal';
import type { ChatMessage } from '../src/service/Messenger';
import { palettes } from '../src/theme/lucidColors';
import { formatMessageTime } from '../src/views/messageMeta';
import {
  PhotoExportError,
  PhotoPermissionError,
  savePhotoToLibrary,
  sharePhoto,
} from '../src/service/photoActions';

let lastModalProps: any = null;

jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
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
    useWindowDimensions: () => ({ width: 390, height: 844 }),
    useColorScheme: () => 'dark',
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));

jest.mock('../src/service/photoActions', () => ({
  PhotoPermissionError: class PhotoPermissionError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'PhotoPermissionError';
    }
  },
  PhotoExportError: class PhotoExportError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'PhotoExportError';
    }
  },
  sharePhoto: jest.fn(),
  savePhotoToLibrary: jest.fn(),
}));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const SAMPLE_BASE64 = '/9j/4AAQSkZJRg==';
const SAMPLE_TIMESTAMP = new Date(2026, 0, 1, 14, 25).getTime();

const makePhotoMessage = (
  state: NonNullable<ChatMessage['photo']>['state'],
  isSent = true,
): ChatMessage => ({
  id: 'msg-1',
  text: '',
  isSent,
  timestamp: SAMPLE_TIMESTAMP,
  photo: { state, transfer: 'transfer-1' },
});

beforeEach(() => {
  jest.clearAllMocks();
  lastModalProps = null;
  Platform.OS = 'ios';
});

describe('PhotoBubble tap handling', () => {
  test('delivered loaded photo calls onOpen and not onRetry, with view hint', async () => {
    const onLoad = jest.fn().mockResolvedValue(SAMPLE_BASE64);
    const onRetry = jest.fn().mockResolvedValue(undefined);
    const onOpen = jest.fn();

    render(
      <PhotoBubble
        message={makePhotoMessage('delivered', true)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={onRetry}
        onOpen={onOpen}
      />,
    );

    const pressable = await screen.findByHintText('Double tap to view photo');
    expect(pressable.props.disabled).toBe(false);
    expect(pressable.props.accessibilityRole).toBe('button');

    await act(async () => {
      fireEvent.press(pressable);
    });

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith({
      base64: SAMPLE_BASE64,
      label: 'Sent photo',
      timestamp: SAMPLE_TIMESTAMP,
    });
    expect(onRetry).not.toHaveBeenCalled();
  });

  test('renders caption and passes it to onOpen without ever rendering message.text', async () => {
    const onLoad = jest.fn().mockResolvedValue(SAMPLE_BASE64);
    const onOpen = jest.fn();
    const captioned: ChatMessage = {
      ...makePhotoMessage('delivered', true),
      text: 'secret wire descriptor',
      caption: '  Mountain trail  ',
    };

    render(
      <PhotoBubble
        message={captioned}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={jest.fn()}
        onOpen={onOpen}
      />,
    );

    expect(await screen.findByText('Mountain trail')).toBeTruthy();
    expect(screen.queryByText('secret wire descriptor')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByHintText('Double tap to view photo'));
    });
    expect(onOpen).toHaveBeenCalledWith({
      base64: SAMPLE_BASE64,
      label: 'Sent photo',
      timestamp: SAMPLE_TIMESTAMP,
      caption: 'Mountain trail',
    });
  });

  test.each(['failed', 'expired'] as const)(
    '%s photo calls onRetry and not onOpen, with retry hint',
    async state => {
      const onLoad = jest.fn().mockResolvedValue(SAMPLE_BASE64);
      const onRetry = jest.fn().mockResolvedValue(undefined);
      const onOpen = jest.fn();

      render(
        <PhotoBubble
          message={makePhotoMessage(state, true)}
          peer="peer-1"
          onLoad={onLoad}
          onRetry={onRetry}
          onOpen={onOpen}
        />,
      );

      await waitFor(() => {
        expect(onLoad).toHaveBeenCalledWith('peer-1', 'msg-1');
      });

      const pressable = screen.getByHintText('Double tap to retry sending');
      expect(pressable.props.disabled).toBe(false);

      await act(async () => {
        fireEvent.press(pressable);
      });

      expect(onRetry).toHaveBeenCalledWith('peer-1', 'msg-1');
      expect(onOpen).not.toHaveBeenCalled();
    },
  );

  test('unloaded photo is disabled when image data is null', async () => {
    const onLoad = jest.fn().mockResolvedValue(null);
    const onRetry = jest.fn().mockResolvedValue(undefined);
    const onOpen = jest.fn();

    render(
      <PhotoBubble
        message={makePhotoMessage('delivered', false)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={onRetry}
        onOpen={onOpen}
      />,
    );

    const placeholder = await screen.findByText('Photo unavailable');
    expect(placeholder.parent?.props.disabled).toBe(true);
    expect(screen.queryByHintText('Double tap to view photo')).toBeNull();
    expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
  });

  test('failed-photo retry immediately displays pending fill, time-outline, busy/disabled button state, and sending label', async () => {
    let rejectRetry!: (err: Error) => void;
    const onLoad = jest.fn().mockResolvedValue(SAMPLE_BASE64);
    const onRetry = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectRetry = reject; }));
    const time = formatMessageTime(SAMPLE_TIMESTAMP);

    render(
      <PhotoBubble
        message={makePhotoMessage('failed', true)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={onRetry}
      />,
    );

    const pressable = await screen.findByHintText('Double tap to retry sending');
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(0);

    fireEvent.press(pressable);
    expect(onRetry).toHaveBeenCalledTimes(1);

    const retryingBubble = screen.getByLabelText(`Sent photo, ${time}, sending`);
    expect(StyleSheet.flatten(retryingBubble.props.style).backgroundColor).toBe(palettes.dark.pendingSentBubble);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(0);
    expect(retryingBubble.props.disabled).toBe(true);
    expect(retryingBubble.props.accessibilityRole).toBe('button');
    expect(retryingBubble.props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(retryingBubble.props['aria-busy']).toBe(true);

    // Double tap while in flight is ignored
    fireEvent.press(retryingBubble);
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectRetry(new Error('network failure'));
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Photo',
      'Could not retry this photo. Try again or choose another photo.',
    );
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(0);
    const restored = screen.getByLabelText(`Sent photo, ${time}, failed`);
    expect(restored.props.disabled).toBe(false);
    expect(restored.props['aria-busy']).toBe(false);
  });

  test('does not flash Photo unavailable in a live region while onLoad is pending, then announces once missing', async () => {
    let resolveLoad!: (data: string | null) => void;
    const onLoad = jest.fn(() => new Promise<string | null>((resolve) => { resolveLoad = resolve; }));

    render(
      <PhotoBubble
        message={makePhotoMessage('delivered', false)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={jest.fn()}
      />,
    );

    // Pending load must NOT flash "Photo unavailable" or announce in a live region
    expect(screen.queryByText('Photo unavailable')).toBeNull();
    const loadingText = screen.getByText('Photo');
    expect(loadingText.props.accessibilityLiveRegion).not.toBe('polite');

    await act(async () => { resolveLoad(null); });
    const missingText = screen.getByText('Photo unavailable');
    expect(missingText.props.accessibilityLiveRegion).toBe('polite');
  });

  test('avoids invalid aria-disabled on role-less web containers when photo is non-interactive', async () => {
    Platform.OS = 'web';
    const onLoad = jest.fn().mockResolvedValue(null);

    render(
      <PhotoBubble
        message={makePhotoMessage('delivered', false)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={jest.fn()}
      />,
    );

    const placeholder = await screen.findByText('Photo unavailable');
    const container = placeholder.parent!;
    expect(container.type).toBe('View');
    expect(container.props.disabled).toBeUndefined();
    expect(container.props['aria-disabled']).toBeUndefined();
    expect(container.props.accessibilityRole).toBeUndefined();
  });

  test('exposes Message options accessibilityAction when onLongPress is provided and omits it otherwise', async () => {
    const onLongPress = jest.fn();
    const onLoad = jest.fn().mockResolvedValue(SAMPLE_BASE64);

    const { rerender } = render(
      <PhotoBubble
        message={makePhotoMessage('delivered', true)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={jest.fn()}
        onLongPress={onLongPress}
      />,
    );

    await screen.findByLabelText('Sent photo');
    const bubbleWithOptions = screen.getByLabelText(/^Sent photo, /);
    expect(bubbleWithOptions.props.accessibilityActions).toEqual([{ name: 'options', label: 'Message options' }]);

    fireEvent(bubbleWithOptions, 'accessibilityAction', { nativeEvent: { actionName: 'options' } });
    expect(onLongPress).toHaveBeenCalledTimes(1);

    rerender(
      <PhotoBubble
        message={makePhotoMessage('delivered', true)}
        peer="peer-1"
        onLoad={onLoad}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.getByLabelText(/^Sent photo, /).props.accessibilityActions).toBeUndefined();
  });
});

describe('PhotoViewerModal', () => {
  test('renders nothing when visible is false', () => {
    const { toJSON } = render(
      <PhotoViewerModal
        visible={false}
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={jest.fn()}
      />,
    );
    expect(toJSON()).toBeNull();
  });

  test('renders image and Close button calls onClose', () => {
    const onClose = jest.fn();
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Received photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={onClose}
      />,
    );

    expect(screen.getByLabelText('Received photo').props.source.uri).toBe(
      `data:image/jpeg;base64,${SAMPLE_BASE64}`,
    );

    fireEvent.press(screen.getByLabelText('Close photo'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('VoiceOver escape from the photo calls onClose', () => {
    const onClose = jest.fn();
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Received photo"
        onClose={onClose}
      />,
    );

    fireEvent(screen.getByLabelText('Received photo'), 'accessibilityEscape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('Share calls sharePhoto with base64', async () => {
    jest.mocked(sharePhoto).mockResolvedValue(undefined);
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Share photo'));
    });

    expect(sharePhoto).toHaveBeenCalledTimes(1);
    expect(sharePhoto).toHaveBeenCalledWith(SAMPLE_BASE64);
  });

  test('Save calls savePhotoToLibrary and updates label to Saved', async () => {
    jest.mocked(savePhotoToLibrary).mockResolvedValue(undefined);
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByText('Save')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save photo'));
    });

    expect(savePhotoToLibrary).toHaveBeenCalledTimes(1);
    expect(savePhotoToLibrary).toHaveBeenCalledWith(SAMPLE_BASE64);
    expect(screen.getByText('Saved')).toBeTruthy();
  });

  test('shows PhotoPermissionError message without raw paths', async () => {
    jest.mocked(savePhotoToLibrary).mockRejectedValue(
      new PhotoPermissionError('Allow photo library access in Settings to save photos.'),
    );
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        onClose={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save photo'));
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Photo',
      'Allow photo library access in Settings to save photos.',
    );
  });

  test('shows PhotoExportError message when export fails', async () => {
    jest.mocked(sharePhoto).mockRejectedValue(
      new PhotoExportError('Sharing is not available on this device.'),
    );
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        onClose={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Share photo'));
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Photo',
      'Sharing is not available on this device.',
    );
  });

  test('shows generic fallback on unexpected error without leaking raw file paths', async () => {
    jest.mocked(sharePhoto).mockRejectedValue(new Error('ENOENT: /private/var/mobile/secret.jpg'));
    jest.mocked(savePhotoToLibrary).mockRejectedValue(new Error('EACCES: /data/user/0/app/photo.jpg'));
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        onClose={jest.fn()}
      />,
    );

    await act(async () => {
      fireEvent.press(screen.getByLabelText('Share photo'));
    });
    await act(async () => {
      fireEvent.press(screen.getByLabelText('Save photo'));
    });

    expect(Alert.alert).toHaveBeenNthCalledWith(
      1,
      'Photo',
      'Could not share this photo. Please try again.',
    );
    expect(Alert.alert).toHaveBeenNthCalledWith(
      2,
      'Photo',
      'Could not save this photo. Please try again.',
    );
    const serialized = JSON.stringify(jest.mocked(Alert.alert).mock.calls);
    expect(serialized).not.toContain('secret.jpg');
    expect(serialized).not.toContain('photo.jpg');
  });

  test('blocks closing mid-save, exposes busy/disabled states on Save and Share, and updates Save accessibilityLabel to Photo saved', async () => {
    let finishSave!: () => void;
    jest.mocked(savePhotoToLibrary).mockReturnValue(new Promise<void>(resolve => { finishSave = resolve; }));
    const onClose = jest.fn();

    const { rerender } = render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={onClose}
      />,
    );

    const saveBtn = () => screen.getByLabelText('Save photo');
    const shareBtn = () => screen.getByLabelText('Share photo');
    const closeBtn = () => screen.getByLabelText('Close photo');

    expect(saveBtn().props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(shareBtn().props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(closeBtn().props.disabled).toBe(false);

    fireEvent.press(saveBtn());
    expect(savePhotoToLibrary).toHaveBeenCalledTimes(1);

    // Mid-save: Close is disabled and escape/requestClose are ignored; Save is busy+disabled; Share is disabled.
    expect(closeBtn().props.disabled).toBe(true);
    expect(closeBtn().props.accessibilityState).toEqual({ disabled: true });
    expect(saveBtn().props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(shareBtn().props.accessibilityState).toEqual({ busy: false, disabled: true });

    fireEvent.press(closeBtn());
    fireEvent(screen.getByLabelText('Sent photo'), 'accessibilityEscape');
    act(() => { lastModalProps?.onRequestClose?.(); });
    fireEvent.press(saveBtn());
    expect(onClose).not.toHaveBeenCalled();
    expect(savePhotoToLibrary).toHaveBeenCalledTimes(1);

    // Resolve save: Save label becomes 'Photo saved', states reset, Close works again.
    await act(async () => { finishSave(); });

    const savedBtn = screen.getByLabelText('Photo saved');
    expect(savedBtn.props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(screen.queryByLabelText('Save photo')).toBeNull();
    expect(shareBtn().props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(closeBtn().props.disabled).toBe(false);

    // Switching to another photo resets the label back to 'Save photo'.
    rerender(
      <PhotoViewerModal
        visible
        base64="/9j/OTHER=="
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={onClose}
      />,
    );
    expect(screen.getByLabelText('Save photo')).toBeTruthy();

    fireEvent.press(closeBtn());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('exposes busy state on Share and disabled state on Save while sharing without blocking Close', async () => {
    let finishShare!: () => void;
    jest.mocked(sharePhoto).mockReturnValue(new Promise<void>(resolve => { finishShare = resolve; }));
    const onClose = jest.fn();

    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        onClose={onClose}
      />,
    );

    fireEvent.press(screen.getByLabelText('Share photo'));
    expect(screen.getByLabelText('Share photo').props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(screen.getByLabelText('Save photo').props.accessibilityState).toEqual({ busy: false, disabled: true });
    expect(screen.getByLabelText('Close photo').props.disabled).toBe(false);

    await act(async () => { finishShare(); });
    expect(screen.getByLabelText('Share photo').props.accessibilityState).toEqual({ busy: false, disabled: false });
    expect(screen.getByLabelText('Save photo').props.accessibilityState).toEqual({ busy: false, disabled: false });
  });

  test('switching photos mid-save does not mark the newly displayed photo as saved', async () => {
    let finishSave!: () => void;
    jest.mocked(savePhotoToLibrary).mockReturnValue(new Promise<void>(resolve => { finishSave = resolve; }));

    const { rerender } = render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="First photo"
        onClose={jest.fn()}
      />,
    );

    fireEvent.press(screen.getByLabelText('Save photo'));
    expect(savePhotoToLibrary).toHaveBeenCalledWith(SAMPLE_BASE64);

    // Switch to a different photo while the first save is still in flight.
    rerender(
      <PhotoViewerModal
        visible
        base64="/9j/SECOND=="
        label="Second photo"
        onClose={jest.fn()}
      />,
    );

    await act(async () => { finishSave(); });

    expect(screen.getByLabelText('Save photo')).toBeTruthy();
    expect(screen.queryByLabelText('Photo saved')).toBeNull();
    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.queryByText('Saved')).toBeNull();
  });

  test('wraps action buttons with flexShrink for narrow 2x screens and sizes image from measured ScrollView layout', () => {
    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        onClose={jest.fn()}
      />,
    );

    const shareButton = screen.getByLabelText('Share photo');
    const saveButton = screen.getByLabelText('Save photo');
    const actionsRow = shareButton.parent!;
    expect(StyleSheet.flatten(actionsRow.props.style).flexWrap).toBe('wrap');
    expect(StyleSheet.flatten(shareButton.props.style).flexShrink).toBe(1);
    expect(StyleSheet.flatten(saveButton.props.style).flexShrink).toBe(1);
    expect(StyleSheet.flatten(screen.getByText('Share').props.style).flexShrink).toBe(1);

    const scrollView = screen.UNSAFE_getByType('ScrollView' as any);
    act(() => {
      fireEvent(scrollView, 'layout', { nativeEvent: { layout: { width: 320, height: 342 } } });
    });

    const image = screen.getByLabelText('Sent photo');
    const imgStyle = StyleSheet.flatten(image.props.style);
    expect(imgStyle.width).toBe(320);
    expect(imgStyle.height).toBe(342);
  });

  test('hides decorative viewer icons with aria-hidden and exposes aria-busy plus a polite live region on save', async () => {
    let finishSave!: () => void;
    jest.mocked(savePhotoToLibrary).mockReturnValue(new Promise<void>((resolve) => { finishSave = resolve; }));

    render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        onClose={jest.fn()}
      />,
    );

    const icons = screen.UNSAFE_getAllByType('Ionicons' as any);
    expect(icons.length).toBeGreaterThanOrEqual(3);
    for (const icon of icons) {
      expect(icon.props['aria-hidden']).toBe(true);
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    }

    expect(screen.getByLabelText('Share photo').props['aria-busy']).toBe(false);
    expect(screen.getByLabelText('Save photo').props['aria-busy']).toBe(false);
    expect(screen.queryByText('Photo saved')).toBeNull();

    fireEvent.press(screen.getByLabelText('Save photo'));
    expect(screen.getByLabelText('Save photo').props['aria-busy']).toBe(true);
    expect(screen.getByLabelText('Share photo').props['aria-busy']).toBe(false);

    await act(async () => { finishSave(); });
    expect(screen.getByLabelText('Photo saved').props['aria-busy']).toBe(false);
    const liveStatus = screen.getByText('Photo saved');
    expect(liveStatus.props.accessibilityLiveRegion).toBe('polite');
  });

  test('switching photos mid-save or mid-share unlocks the new photo, ignores stale rejection alerts, and preserves the new photo busy lock', async () => {
    let rejectFirstSave!: (err: Error) => void;
    let finishSecondSave!: () => void;
    jest.mocked(savePhotoToLibrary)
      .mockReturnValueOnce(new Promise<void>((_resolve, reject) => { rejectFirstSave = reject; }))
      .mockReturnValueOnce(new Promise<void>((resolve) => { finishSecondSave = resolve; }));

    const onClose = jest.fn();
    const { rerender } = render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="First photo"
        onClose={onClose}
      />,
    );

    fireEvent.press(screen.getByLabelText('Save photo'));
    expect(screen.getByLabelText('Save photo').props.disabled).toBe(true);
    expect(screen.getByLabelText('Close photo').props.disabled).toBe(true);

    // Switch to photo B while photo A's save is still pending: photo B must be unlocked immediately.
    rerender(
      <PhotoViewerModal
        visible
        base64="/9j/SECOND=="
        label="Second photo"
        onClose={onClose}
      />,
    );

    expect(screen.getByLabelText('Save photo').props.disabled).toBe(false);
    expect(screen.getByLabelText('Share photo').props.disabled).toBe(false);
    expect(screen.getByLabelText('Close photo').props.disabled).toBe(false);

    // Start saving photo B while photo A's save is still pending.
    fireEvent.press(screen.getByLabelText('Save photo'));
    expect(savePhotoToLibrary).toHaveBeenLastCalledWith('/9j/SECOND==');
    expect(screen.getByLabelText('Save photo').props['aria-busy']).toBe(true);

    // Stale photo A save rejects: must NOT alert on photo B and must NOT clear photo B's busy lock.
    await act(async () => {
      rejectFirstSave(new PhotoExportError('Stale first photo failure'));
    });
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Save photo').props['aria-busy']).toBe(true);
    expect(screen.getByLabelText('Save photo').props.disabled).toBe(true);

    // Photo B save completes cleanly.
    await act(async () => { finishSecondSave(); });
    expect(screen.getByLabelText('Photo saved')).toBeTruthy();
    expect(screen.getByLabelText('Photo saved').props['aria-busy']).toBe(false);

    // Also test stale share rejection after switching photos.
    let rejectStaleShare!: (err: Error) => void;
    jest.mocked(sharePhoto).mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => { rejectStaleShare = reject; }),
    );
    fireEvent.press(screen.getByLabelText('Share photo'));
    rerender(
      <PhotoViewerModal
        visible
        base64="/9j/THIRD=="
        label="Third photo"
        onClose={onClose}
      />,
    );
    expect(screen.getByLabelText('Share photo').props.disabled).toBe(false);
    await act(async () => {
      rejectStaleShare(new PhotoExportError('Stale share failure'));
    });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test('received PhotoBubble transitioning waiting -> delivered never commits an intermediate Photo unavailable frame while reloading', async () => {
    let resolveReload!: (value: string | null) => void;
    const onLoad = jest.fn()
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(new Promise<string | null>((resolve) => { resolveReload = resolve; }));
    const waitingMsg: ChatMessage = {
      id: 'p-incoming',
      text: '',
      timestamp: 1000,
      isSent: false,
      photo: { state: 'waiting', transfer: 'transfer-1' },
    };
    const deliveredMsg: ChatMessage = {
      ...waitingMsg,
      photo: { ...waitingMsg.photo!, state: 'delivered' },
    };

    let canObserve = false;
    const committedPlaceholders: Array<{ text: string; live: unknown }> = [];
    const React = require('react');
    const Observer = ({ msg }: { msg: ChatMessage }) => {
      React.useLayoutEffect(() => {
        if (!canObserve) return;
        const node = screen.queryByText(/Photo unavailable|Waiting for photo|^Photo$/);
        if (node) {
          committedPlaceholders.push({
            text: String(node.props.children),
            live: node.props.accessibilityLiveRegion,
          });
        }
      });
      return <PhotoBubble peer="peer-1" message={msg} onLoad={onLoad} onRetry={jest.fn()} />;
    };

    const { rerender } = render(<Observer msg={waitingMsg} />);
    expect(await screen.findByText('Waiting for photo')).toBeTruthy();

    canObserve = true;
    committedPlaceholders.length = 0;
    rerender(<Observer msg={deliveredMsg} />);
    expect(committedPlaceholders.length).toBeGreaterThanOrEqual(1);
    expect(committedPlaceholders.some((c) => c.text === 'Photo unavailable')).toBe(false);
    expect(screen.queryByText('Photo unavailable')).toBeNull();
    expect(screen.getByText('Photo').props.accessibilityLiveRegion).toBeUndefined();

    await act(async () => { resolveReload(SAMPLE_BASE64); });
    expect(screen.getByLabelText('Received photo')).toBeTruthy();
  });

  test('PhotoBubble keeps button role and Pressable on Web when uploading snapshot arrives mid-retry', async () => {
    const prevOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    let resolveRetry!: () => void;
    const onRetry = jest.fn(() => new Promise<void>((resolve) => { resolveRetry = resolve; }));
    const failedMsg: ChatMessage = {
      id: 'p-retry',
      text: '',
      timestamp: 2000,
      isSent: true,
      failed: true,
      photo: { state: 'failed', transfer: 'transfer-1' },
    };
    const uploadingMsg: ChatMessage = {
      ...failedMsg,
      failed: false,
      pending: true,
      photo: { ...failedMsg.photo!, state: 'uploading' },
    };

    try {
      const { rerender } = render(
        <PhotoBubble peer="peer-1" message={failedMsg} onLoad={jest.fn().mockResolvedValue(SAMPLE_BASE64)} onRetry={onRetry} />,
      );
      const btn = screen.getByRole('button');
      act(() => { fireEvent.press(btn); });

      rerender(
        <PhotoBubble peer="peer-1" message={uploadingMsg} onLoad={jest.fn().mockResolvedValue(SAMPLE_BASE64)} onRetry={onRetry} />,
      );
      const midRetry = screen.getByRole('button');
      expect(midRetry.props.disabled).toBe(true);
      expect(midRetry.props.accessibilityRole).toBe('button');
      expect(midRetry.props['aria-busy']).toBe(true);

      await act(async () => { resolveRetry(); });
    } finally {
      Object.defineProperty(Platform, 'OS', { value: prevOS, configurable: true });
    }
  });

  test('renders selectable bounded caption in fullscreen when provided and omits caption ScrollView otherwise', () => {
    const { rerender } = render(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        caption="  View from the ridge  "
        onClose={jest.fn()}
      />,
    );

    const captionNode = screen.getByText('View from the ridge');
    expect(captionNode.props.selectable).toBe(true);
    expect(StyleSheet.flatten(captionNode.props.style).color).toBe('#FFFFFF');
    const scrollViews = screen.UNSAFE_getAllByType('ScrollView' as any);
    expect(scrollViews).toHaveLength(2);
    expect(StyleSheet.flatten(scrollViews[1].props.style).maxHeight).toBe(120);

    rerender(
      <PhotoViewerModal
        visible
        base64={SAMPLE_BASE64}
        label="Sent photo"
        timestamp={SAMPLE_TIMESTAMP}
        caption="   "
        onClose={jest.fn()}
      />,
    );
    expect(screen.UNSAFE_getAllByType('ScrollView' as any)).toHaveLength(1);
    expect(screen.queryByText('View from the ridge')).toBeNull();
  });
});
