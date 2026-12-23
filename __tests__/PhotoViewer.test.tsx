import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Platform } from 'react-native';
import { PhotoBubble } from '../src/components/PhotoBubble';
import { PhotoViewerModal } from '../src/components/PhotoViewerModal';
import type { ChatMessage } from '../src/service/Messenger';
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
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s },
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
});
