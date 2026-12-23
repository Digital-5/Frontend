import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Keyboard, Platform, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import ChatView from '../src/views/ChatView';
import ChatOverview, { type Chat } from '../src/views/ChatOverview';
import { ScreenPrivacy } from '../src/components/ScreenPrivacy';
import { ApiError } from '../src/service/api';
import type { ChatMessage } from '../src/service/Messenger';
import { PROFILE_LIMITS } from '../src/service/profileLimits';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import { INPUT_WARNING_COLORS } from '../src/views/profileInputLimit';
import { chatProps } from '../test/chatProps';

const mockInputFocus = jest.fn();
let mockSafeAreaInsets = { top: 0, bottom: 0 };

// This project runs Jest in Node: replace native host views, while rendering Modal children when visible.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    TextInput: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ focus: mockInputFocus }));
      return React.createElement('TextInput', props);
    }),
    ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'View',
    ScrollView: 'ScrollView',
    Modal: ({ visible, children, ...rest }: any) =>
      React.createElement('Modal', { visible, ...rest }, visible ? children : null),
    TouchableOpacity: 'TouchableOpacity',
    Pressable: 'Pressable',
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent }: any) => React.createElement(
      'View',
      {},
      ListHeaderComponent ?? null,
      data.length === 0
        ? (typeof ListEmptyComponent === 'function' ? ListEmptyComponent() : ListEmptyComponent ?? null)
        : data.map((item: any) =>
          React.createElement(React.Fragment, { key: item.id ?? item.uuid }, renderItem({ item }))),
    ),
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) =>
        [s]
          .flat(Infinity)
          .filter(Boolean)
          .reduce((acc: Record<string, unknown>, item) => ({ ...acc, ...(item as object) }), {}),
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Platform: {
      OS: 'android',
      select(options: Record<string, unknown>) {
        return options[this.OS] ?? options.default;
      },
    },
    Keyboard: { addListener: () => ({ remove() {} }) },
    Alert: { alert: jest.fn() },
    useColorScheme: () => 'dark',
    useWindowDimensions: () => ({ width: 384, height: 832, fontScale: 1 }),
    Animated: {
      View: 'View',
      Value: class {
        setValue() {}
        interpolate() { return 0; }
        stopAnimation() {}
      },
      spring: () => ({ start: () => {}, stop: () => {} }),
    },
    PanResponder: {
      create: () => ({ panHandlers: {} }),
    },
  };
});

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../src/service/photoActions', () => ({ savePhotoToLibrary: jest.fn(), sharePhoto: jest.fn() }));
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockSafeAreaInsets }));
jest.mock('../src/components', () => ({
  Icon: 'Icon',
  IdentityChangedNotice: () => null,
  SafetyNumber: () => null,
  ChatHeader: ({ onOpenProfile, onPressIdentity, onHeightChange }: any) =>
    require('react').createElement(
      'View',
      {
        testID: 'mock-chat-header',
        onLayout: onHeightChange ? (e: any) => onHeightChange(Math.ceil(e.nativeEvent.layout.height)) : undefined,
      },
      require('react').createElement('TouchableOpacity', {
        accessible: true,
        accessibilityRole: 'button',
        accessibilityLabel: 'Open contact profile',
        onPress: onOpenProfile,
      }),
      require('react').createElement('TouchableOpacity', {
        accessible: true,
        accessibilityRole: 'button',
        accessibilityLabel: 'Open identity review',
        onPress: onPressIdentity,
      }),
    ),
}));
jest.mock('../src/components/PhotoAction', () => ({ PhotoAction: () => null }));
jest.mock('expo-camera', () => ({
  CameraView: 'Camera',
  Camera: {
    getCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  },
}));
jest.mock('../src/views/AddChatView', () => () => null);
jest.mock('../src/views/photoPicker', () => ({ PhotoAccessError: class extends Error {} }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'fixture' }));
jest.mock('../assets/profile.jpeg', () => 1);

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const tap = (element: ReturnType<typeof screen.getByText>) =>
  act(async () => { fireEvent.press(element); });
const longPress = (element: ReturnType<typeof screen.getByText>) =>
  act(async () => { fireEvent(element, 'longPress'); });

const textMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  text: 'Hello there',
  isSent: false,
  timestamp: new Date(2026, 0, 1, 12, 0).getTime(),
  ...overrides,
});

const photoMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'p1',
  text: 'private descriptor never shown',
  isSent: true,
  timestamp: new Date(2026, 0, 1, 12, 5).getTime(),
  photo: { state: 'delivered', transfer: 't1' },
  ...overrides,
});

const sampleChat: Chat = {
  uuid: 'peer-1',
  username: 'alice',
  name: 'Alice',
  lastMessage: 'Hey!',
  timestamp: '12:00',
  avatar: 1,
  unreadCount: 0,
};

function renderChat(messages: ChatMessage[], overrides: Partial<Parameters<typeof ChatView>[0]> = {}) {
  const onSend = jest.fn();
  const onDeleteMessage = jest.fn(async () => {});
  render(
    <ChatView
      {...chatProps}
      chatPartnerName="Alice"
      messages={messages}
      onSend={onSend}
      peer="peer-1"
      onDeleteMessage={onDeleteMessage}
      {...overrides}
    />,
  );
  return { onSend, onDeleteMessage };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSafeAreaInsets = { top: 0, bottom: 0 };
  Platform.OS = 'android';
});

describe('ChatView message actions', () => {
  it('long-pressing a text bubble opens the action menu', async () => {
    renderChat([textMsg()]);
    await longPress(screen.getByText('Hello there'));
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();
  });

  it('Copy text copies the message text with expo-clipboard', async () => {
    renderChat([textMsg({ text: 'Copy me' })]);
    await longPress(screen.getByText('Copy me'));
    await tap(screen.getByText('Copy text'));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Copy me');
    expect(screen.queryByText('Copy text')).toBeNull();
  });

  it('Reply opens the preview bar, can be cancelled, and attaches replyTo on send', async () => {
    const { onSend } = renderChat([textMsg({ id: 'orig-1', text: 'First   message\nhere' })]);
    await longPress(screen.getByText('First   message\nhere'));
    await tap(screen.getByText('Reply'));
    expect(screen.getByText('Replying to Alice')).toBeTruthy();
    expect(screen.getByText('First message here', { normalizer: (text) => text })).toBeTruthy();

    await tap(screen.getByLabelText('Cancel reply'));
    expect(screen.queryByText('Replying to Alice')).toBeNull();

    await longPress(screen.getByText('First   message\nhere'));
    await tap(screen.getByText('Reply'));
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'My reply');
    await tap(screen.getByLabelText('Send message'));

    expect(onSend).toHaveBeenCalledWith('My reply', {
      id: 'orig-1',
      owner: 'peer',
      author: '',
      snippet: 'First message here',
    });
    expect(screen.queryByText('Replying to Alice')).toBeNull();
  });

  it('renders quoted reply author and snippet inside bubbles', () => {
    renderChat([
      textMsg({
        id: 'r1',
        text: 'Sounds good',
        isSent: true,
        replyTo: { id: 'orig-1', author: 'Alice', snippet: 'Meet at noon?' },
      }),
    ]);
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Meet at noon?')).toBeTruthy();
    expect(screen.getByText(/Sounds good/)).toBeTruthy();
  });

  it('Delete locally invokes onDeleteMessage and shows safe alert on failure', async () => {
    const onDeleteMessage = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('/private/secret/chat.db'));
    renderChat([textMsg({ id: 'm-del', text: 'Remove me' })], { onDeleteMessage });

    await longPress(screen.getByText('Remove me'));
    await tap(screen.getByText('Delete locally'));
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', 'm-del');
    expect(Alert.alert).not.toHaveBeenCalled();

    await longPress(screen.getByText('Remove me'));
    await tap(screen.getByText('Delete locally'));
    expect(Alert.alert).toHaveBeenCalledWith('Message', 'Could not delete this message.');
    expect(JSON.stringify(jest.mocked(Alert.alert).mock.calls)).not.toContain('/private/secret/chat.db');
  });

  it('does not show an alert if Delete locally rejects after ChatView unmounts', async () => {
    let rejectDelete!: (err: Error) => void;
    const onDeleteMessage = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectDelete = reject; }));
    const { unmount } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg({ id: 'm-unmount-del', text: 'Delete before unmount' })]}
        peer="peer-1"
        onDeleteMessage={onDeleteMessage}
      />,
    );

    await longPress(screen.getByText('Delete before unmount'));
    fireEvent.press(screen.getByText('Delete locally'));
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', 'm-unmount-del');

    unmount();
    await act(async () => {
      rejectDelete(new Error('db closed'));
    });
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('long-pressing a PhotoBubble shows Reply and Delete locally without Copy text', async () => {
    const { onSend, onDeleteMessage } = renderChat([photoMsg()]);
    const bubble = await screen.findByText('Photo unavailable');

    await longPress(bubble);
    expect(screen.queryByText('Copy text')).toBeNull();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();

    await tap(screen.getByText('Reply'));
    expect(screen.getByText('Replying to You')).toBeTruthy();
    expect(screen.getByText('Photo')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Nice shot');
    await tap(screen.getByLabelText('Send message'));
    expect(onSend).toHaveBeenCalledWith('Nice shot', {
      id: 'p1',
      owner: 'self',
      author: '',
      snippet: 'Photo',
    });

    await longPress(bubble);
    await tap(screen.getByText('Delete locally'));
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', 'p1');
  });

  it('hides permanent 3-dots options button on mobile while supporting long-press on bubble and row gutter', async () => {
    for (const os of ['android', 'ios'] as const) {
      Platform.OS = os;
      const { unmount } = render(
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={[
            textMsg({ id: 'm-mob', text: 'Mobile msg', isSent: true }),
            photoMsg({ id: 'p-mob' }),
          ]}
          peer="peer-1"
          onDeleteMessage={jest.fn(async () => {})}
        />,
      );
      await act(async () => {});

      expect(screen.queryByTestId('message-options-m-mob')).toBeNull();
      expect(screen.queryByTestId('message-options-p-mob')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Message options' })).toBeNull();
      expect(screen.UNSAFE_queryAllByProps({ name: 'ellipsis-vertical' })).toHaveLength(0);

      // Row gutters are hidden from assistive technology yet open the action sheet on long-press.
      const textGutter = screen.getByTestId('message-gutter-m-mob', { includeHiddenElements: true });
      expect(textGutter.props.accessible).toBe(false);
      expect(textGutter.props.accessibilityElementsHidden).toBe(true);
      expect(textGutter.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(textGutter.props['aria-hidden']).toBe(true);
      expect(textGutter.props.focusable).toBe(false);
      expect(textGutter.props.tabIndex).toBe(-1);

      await longPress(textGutter);
      expect(screen.getByText('Copy text')).toBeTruthy();
      expect(screen.getByText('Delete locally')).toBeTruthy();
      await tap(screen.getByText('Cancel'));

      await longPress(screen.getByTestId('message-gutter-p-mob', { includeHiddenElements: true }));
      expect(screen.queryByText('Copy text')).toBeNull();
      expect(screen.getByText('Reply')).toBeTruthy();
      expect(screen.getByText('Delete locally')).toBeTruthy();
      unmount();
    }
  });

  it('provides a focusable Message options button on web text rows without triggering retry', async () => {
    Platform.OS = 'web';
    const onRetry = jest.fn(async () => {});
    renderChat([textMsg({ id: 'm-opt', text: 'Failed msg', isSent: true, failed: true })], { onRetry });

    const optionsButton = screen.getByRole('button', { name: 'Message options' });
    await tap(optionsButton);

    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete unsent message')).toBeTruthy();
  });

  it('provides a focusable Message options button on web photo rows without opening the photo viewer', async () => {
    Platform.OS = 'web';
    const onLoadPhoto = jest.fn(async () => '/9j/4AAQ==');
    renderChat([photoMsg({ id: 'p-opt' })], { onLoadPhoto });
    await screen.findByLabelText('Sent photo');

    const optionsButton = screen.getByRole('button', { name: 'Message options' });
    await tap(optionsButton);

    expect(screen.queryByText('Copy text')).toBeNull();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();
    expect(screen.queryByLabelText('Close photo')).toBeNull();
  });

  it('opens message options and starts reply via accessibilityActions on the text bubble Pressable', async () => {
    renderChat([textMsg({ id: 'm-a11y', text: 'Accessible text' })]);
    const bubble = screen.getByTestId('message-body-m-a11y');
    expect(bubble.props.accessibilityActions).toEqual([
      { name: 'options', label: 'Message options' },
      { name: 'reply', label: 'Reply' },
    ]);

    await act(async () => {
      fireEvent(bubble, 'accessibilityAction', { nativeEvent: { actionName: 'options' } });
    });
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();

    await tap(screen.getByText('Cancel'));
    await act(async () => {
      fireEvent(bubble, 'accessibilityAction', { nativeEvent: { actionName: 'reply' } });
    });
    expect(screen.getByText('Replying to Alice')).toBeTruthy();
  });

  it('omits and ignores the reply accessibilityAction while a heldDraft is active', async () => {
    renderChat([
      textMsg({ id: 'm-a11y-held', text: 'Regular text' }),
      textMsg({ id: 'm-held', text: 'Held text', isSent: true, held: true }),
    ]);
    const bubble = screen.getByTestId('message-body-m-a11y-held');
    expect(bubble.props.accessibilityActions).toEqual([{ name: 'options', label: 'Message options' }]);

    await act(async () => {
      fireEvent(bubble, 'accessibilityAction', { nativeEvent: { actionName: 'reply' } });
    });
    expect(screen.queryByText('Replying to Alice')).toBeNull();
  });

  it('shows pending clock feedback and blocks double-tap while retrying a failed text, then alerts on rejection', async () => {
    let rejectRetry!: (err: Error) => void;
    const onRetry = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectRetry = reject; }));
    renderChat([textMsg({ id: 'm-retry', text: 'Retry me', isSent: true, failed: true })], { onRetry });

    const bubble = () => screen.getByTestId('message-body-m-retry');
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(0);

    fireEvent.press(bubble());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith('peer-1', 'm-retry');

    // Immediate pending/sending feedback + disabled double-tap
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(0);
    expect(bubble().props.disabled).toBe(true);
    expect(bubble().props.accessibilityState).toEqual({ busy: true, disabled: true });

    fireEvent.press(bubble());
    expect(onRetry).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectRetry(new Error('sqlite /private/secret.db locked'));
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Message',
      'Could not retry sending this message. Try again later.',
    );
    expect(JSON.stringify(jest.mocked(Alert.alert).mock.calls)).not.toContain('secret.db');
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(1);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' })).toHaveLength(0);
    expect(bubble().props.disabled).toBe(false);
  });

  it('clears retryExact while actively retrying so verbose mode never shows "sending — tap to retry"', async () => {
    let rejectRetry!: (err: Error) => void;
    const onRetry = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectRetry = reject; }));
    renderChat(
      [textMsg({
        id: 'm-exact',
        text: 'Uncertain msg',
        isSent: true,
        textOutcome: 'delivery uncertain',
        retryExact: true,
      })],
      { onRetry, verboseDeliveryLabels: true },
    );

    expect(screen.getByText(/delivery uncertain — tap to retry/)).toBeTruthy();

    const bubble = () => screen.getByTestId('message-body-m-exact');
    fireEvent.press(bubble());
    expect(onRetry).toHaveBeenCalledWith('peer-1', 'm-exact');

    expect(screen.getByText(/\bsending\b/)).toBeTruthy();
    expect(screen.queryByText(/sending — tap to retry/)).toBeNull();
    expect(screen.queryByText(/tap to retry/)).toBeNull();

    await act(async () => {
      rejectRetry(new Error('retry failed'));
    });
    expect(screen.getByText(/delivery uncertain — tap to retry/)).toBeTruthy();
  });

  it('renders a distinct alert error state with Retry and disables Send when loadError is set', async () => {
    const onRetryLoad = jest.fn();
    const { onSend } = renderChat([], {
      loadingMessages: false,
      loadError: 'Could not load chat history.',
      onRetryLoad,
    });

    expect(screen.queryByText('No messages yet')).toBeNull();
    const alertText = screen.getByRole('alert');
    expect(alertText.props.children).toBe('Could not load chat history.');

    // Overlay must accept pointer events so Retry is tappable on native devices.
    const retryButton = screen.getByRole('button', { name: 'Retry' });
    let ancestor = retryButton.parent;
    while (ancestor) {
      expect(ancestor.props.pointerEvents).not.toBe('none');
      ancestor = ancestor.parent;
    }

    await tap(retryButton);
    expect(onRetryLoad).toHaveBeenCalledTimes(1);

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Draft during error');
    const sendButton = screen.getByLabelText('Send message');
    expect(sendButton.props.disabled).toBe(true);
    await tap(sendButton);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('hides the loadError state while loadingMessages is true', () => {
    renderChat([], {
      loadingMessages: true,
      loadError: 'Could not load chat history.',
      onRetryLoad: jest.fn(),
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('No messages yet')).toBeNull();
  });

  it('dismisses the message action sheet on accessibilityEscape and exposes button role on backdrop', async () => {
    renderChat([textMsg({ text: 'Dismiss me' })]);
    await longPress(screen.getByText('Dismiss me'));

    expect(screen.getByRole('button', { name: 'Close actions' })).toBeTruthy();

    fireEvent(screen.getByText('Copy text'), 'accessibilityEscape');
    expect(screen.queryByText('Copy text')).toBeNull();
  });

  it('dismisses the contact profile and rename modal on accessibilityEscape', async () => {
    renderChat([textMsg()], {
      onReadProtection: async () => false,
      onReadGrant: async () => false,
    });

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    expect(screen.getByText('Privacy and security')).toBeTruthy();
    expect(screen.getByText('Verify safety number')).toBeTruthy();

    await tap(screen.getByLabelText('Edit display name'));
    expect(screen.getByLabelText('Contact name')).toBeTruthy();

    // Escape from rename steps back to profile card.
    fireEvent(screen.getByLabelText('Contact name'), 'accessibilityEscape');
    expect(screen.queryByLabelText('Contact name')).toBeNull();
    expect(screen.getByText('Verify safety number')).toBeTruthy();

    // Escape from profile closes the modal completely.
    fireEvent(screen.getByText('Verify safety number'), 'accessibilityEscape');
    expect(screen.queryByText('Verify safety number')).toBeNull();
  });

  it('defers opening the identity modal until Profile modal onDismiss on iOS, opens directly on Android, and renders a compact Verify safety number disclosure row without duplicate SafetyNumber', async () => {
    const onCompare = jest.fn(async () => ({
      peer: 'peer-1',
      fingerprint: '33333 44444',
      safetyNumber: '01234 56789 12345 67890 23456 78901 34567 89012 45678 90123 56789 01234',
      qrPayload: `D5:sn:1:${'A'.repeat(43)}:${'B'.repeat(43)}`,
      revision: 1,
      heldIds: [],
    }));
    const trust = { ...chatProps.trust, onCompare };

    // iOS: defer until Profile PrivacyModal onDismiss fires
    Platform.OS = 'ios';
    const { unmount } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        trust={trust}
        onReadProtection={async () => false}
        onReadGrant={async () => false}
      />,
    );

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    const compareButton = screen.getByLabelText('Verify safety number');
    const rowStyle = StyleSheet.flatten(compareButton.props.style);
    expect(rowStyle.alignSelf).toBe('stretch');
    expect(rowStyle.minHeight).toBeGreaterThanOrEqual(48);
    expect(screen.getByText('Not verified yet')).toBeTruthy();
    expect(screen.queryByTestId('safety-number-card')).toBeNull();

    // Find the currently visible Profile Modal before dismissing it
    const profileModal = screen.UNSAFE_getAllByType('Modal' as any).find((m) => m.props.visible);
    expect(profileModal).toBeDefined();

    await tap(compareButton);
    // Profile modal closed, identity modal NOT yet open on iOS!
    expect(screen.queryByText('Privacy and security')).toBeNull();
    expect(onCompare).not.toHaveBeenCalled();
    expect(screen.queryByText('Mark as verified')).toBeNull();

    // Once iOS finishes dismissing the Profile modal, onDismiss opens the identity modal.
    await act(async () => {
      profileModal!.props.onDismiss?.();
    });
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Mark as verified')).toBeTruthy();

    // Closing identity modal and later closing profile normally must NOT re-open identity modal on onDismiss.
    await tap(screen.getByText('Close'));
    expect(screen.queryByText('Mark as verified')).toBeNull();
    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    await tap(screen.getByText('Close'));
    await act(async () => {
      profileModal!.props.onDismiss?.();
    });
    expect(onCompare).toHaveBeenCalledTimes(1);
    unmount();

    // Android: opens identity modal directly without waiting for onDismiss.
    Platform.OS = 'android';
    onCompare.mockClear();
    renderChat([textMsg()], {
      trust,
      onReadProtection: async () => false,
      onReadGrant: async () => false,
    });
    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    await tap(screen.getByLabelText('Verify safety number'));
    expect(screen.queryByText('Privacy and security')).toBeNull();
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Mark as verified')).toBeTruthy();
  });

  it('renders Contact Info safety disclosure row status subtitles and hidden decorative icons across unverified, verified, and changed states', async () => {
    const { rerender } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        onReadProtection={async () => false}
        onReadGrant={async () => false}
      />,
    );

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    expect(screen.getByText('Not verified yet')).toBeTruthy();
    expect(screen.getByTestId('profile-verify-safety-number').props.accessibilityHint).toBe('Not verified yet');
    expect(screen.queryByTestId('safety-number-card')).toBeNull();
    for (const iconName of ['shield-outline', 'chevron-forward']) {
      const icon = screen.UNSAFE_getByProps({ name: iconName });
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(icon.props['aria-hidden']).toBe(true);
    }

    rerender(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        trust={{ ...chatProps.trust, isVerified: true, isRequired: false }}
        onReadProtection={async () => false}
        onReadGrant={async () => false}
      />,
    );
    expect(screen.getByText('Verified')).toBeTruthy();
    expect(screen.getByTestId('profile-verify-safety-number').props.accessibilityHint).toBe('Verified');
    expect(screen.UNSAFE_getByProps({ name: 'shield-checkmark' }).props.accessible).toBe(false);

    rerender(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        trust={{ ...chatProps.trust, isVerified: true, isRequired: true }}
        onReadProtection={async () => false}
        onReadGrant={async () => false}
      />,
    );
    expect(screen.getByText('Safety number changed · Review')).toBeTruthy();
    expect(screen.getByTestId('profile-verify-safety-number').props.accessibilityHint).toBe('Safety number changed · Review');
    expect(screen.UNSAFE_getByProps({ name: 'shield' }).props.accessible).toBe(false);
  });

  it('remounts IdentityReview when peer changes so stale mismatch notices cannot leak between peers', async () => {
    const onCompare = jest.fn(async () => ({
      peer: 'peer-1',
      fingerprint: '33333 44444',
      safetyNumber: '01234 56789 12345 67890 23456 78901 34567 89012 45678 90123 56789 01234',
      qrPayload: `D5:sn:1:${'A'.repeat(43)}:${'B'.repeat(43)}`,
      revision: 1,
      heldIds: [],
    }));
    const onMismatch = jest.fn(async () => {});
    const trust = { ...chatProps.trust, isRequired: true, onCompare, onMismatch };

    const { rerender } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        trust={trust}
      />,
    );

    await tap(screen.getByRole('button', { name: 'Open identity review' }));
    await tap(await screen.findByText('Numbers don’t match'));
    expect(onMismatch).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Contact marked unverified\./)).toBeTruthy();
    expect(screen.getAllByTestId('identity-review-banner')).toHaveLength(1);

    rerender(
      <ChatView
        {...chatProps}
        chatPartnerName="Bob"
        messages={[textMsg({ id: 'm-bob', text: 'Hi from Bob' })]}
        peer="peer-2"
        trust={{ ...trust, isRequired: false }}
      />,
    );
    expect(screen.queryByText(/Contact marked unverified\./)).toBeNull();
  });

  it('exposes button role and disabled state on Send and >=44x44 touch target on replyPreviewClose', async () => {
    renderChat([textMsg({ id: 'm-hit', text: 'Reply target' })]);

    const sendButton = () => screen.getByRole('button', { name: 'Send message' });
    expect(sendButton().props.accessibilityState).toEqual({ disabled: true });

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Hello');
    expect(sendButton().props.accessibilityState).toEqual({ disabled: false });

    await longPress(screen.getByText('Reply target'));
    await tap(screen.getByText('Reply'));
    const cancelReply = screen.getByRole('button', { name: 'Cancel reply' });
    const flat = StyleSheet.flatten(cancelReply.props.style);
    const slop = cancelReply.props.hitSlop;
    const slopObj = typeof slop === 'number'
      ? { top: slop, bottom: slop, left: slop, right: slop }
      : (slop ?? { top: 0, bottom: 0, left: 0, right: 0 });
    expect((flat.width ?? 0) + (slopObj.left ?? 0) + (slopObj.right ?? 0)).toBeGreaterThanOrEqual(44);
    expect((flat.height ?? 0) + (slopObj.top ?? 0) + (slopObj.bottom ?? 0)).toBeGreaterThanOrEqual(44);
  });

  it('alerts when Clipboard.setStringAsync returns false or throws, and shows a polite auto-clearing toast on success', async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(Clipboard.setStringAsync)
        .mockResolvedValueOnce(false)
        .mockRejectedValueOnce(new Error('clipboard unavailable'))
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true);

      const { unmount } = render(
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={[textMsg({ id: 'm-copy', text: 'Copy feedback text' })]}
          peer="peer-1"
        />,
      );

      // Boolean false -> alert, no toast
      await longPress(screen.getByText('Copy feedback text'));
      await tap(screen.getByText('Copy text'));
      expect(Alert.alert).toHaveBeenCalledWith('Message', 'Could not copy this message.');
      expect(screen.queryByText('Message copied.')).toBeNull();

      jest.mocked(Alert.alert).mockClear();

      // Thrown error -> alert, no toast
      await longPress(screen.getByText('Copy feedback text'));
      await tap(screen.getByText('Copy text'));
      expect(Alert.alert).toHaveBeenCalledWith('Message', 'Could not copy this message.');
      expect(screen.queryByText('Message copied.')).toBeNull();

      jest.mocked(Alert.alert).mockClear();

      // Success -> polite toast auto-clears after 2.5s
      await longPress(screen.getByText('Copy feedback text'));
      await tap(screen.getByText('Copy text'));
      expect(Alert.alert).not.toHaveBeenCalled();
      const toast = screen.getByText('Message copied.');
      expect(toast.props.accessibilityLiveRegion).toBe('polite');

      act(() => { jest.advanceTimersByTime(2499); });
      expect(screen.getByText('Message copied.')).toBeTruthy();
      act(() => { jest.advanceTimersByTime(1); });
      expect(screen.queryByText('Message copied.')).toBeNull();

      // Unmount while toast timer is active cleans up cleanly
      await longPress(screen.getByText('Copy feedback text'));
      await tap(screen.getByText('Copy text'));
      expect(screen.getByText('Message copied.')).toBeTruthy();
      unmount();
      act(() => { jest.advanceTimersByTime(3000); });
    } finally {
      jest.useRealTimers();
    }
  });

  it('uses minHeight/flex-safe replyPreviewBar, announces preview politely, labels composer Message, and focuses composer on reply', async () => {
    renderChat([textMsg({ id: 'm-focus', text: 'Focus target' })]);

    const composer = screen.getByLabelText('Message');
    expect(composer).toBeTruthy();
    expect(StyleSheet.flatten(composer.props.style).borderColor).toBe(palettes.dark.onSurfaceVariant);

    await longPress(screen.getByText('Focus target'));
    await tap(screen.getByText('Reply'));

    expect(mockInputFocus).toHaveBeenCalledTimes(1);
    const authorText = screen.getByText('Replying to Alice');
    expect(authorText.props.accessibilityLiveRegion).toBe('polite');

    const previewContent = authorText.parent!;
    const contentStyle = StyleSheet.flatten(previewContent.props.style);
    expect(contentStyle.minWidth).toBe(0);
    expect(contentStyle.marginEnd).toBe(8);

    const previewBar = previewContent.parent!;
    const barStyle = StyleSheet.flatten(previewBar.props.style);
    expect(barStyle.height).toBeUndefined();
    expect(barStyle.minHeight).toBe(44);
    expect(barStyle.paddingVertical).toBe(6);

    const closeBtn = screen.getByRole('button', { name: 'Cancel reply' });
    const closeStyle = StyleSheet.flatten(closeBtn.props.style);
    expect(closeStyle.minWidth).toBe(44);
    expect(closeStyle.minHeight).toBe(44);
    expect(closeStyle.flexShrink).toBe(0);
  });

  it('uses onSurfaceVariant for disabled Send icon in both dark and light modes and outline border on composer', () => {
    const { rerender } = render(
      <ThemeContext.Provider value="dark">
        <ChatView {...chatProps} chatPartnerName="Alice" messages={[]} peer="peer-1" />
      </ThemeContext.Provider>,
    );
    const darkSendIcon = screen.UNSAFE_getByProps({ name: 'send' });
    expect(darkSendIcon.props.color).toBe(palettes.dark.onSurfaceVariant);
    expect(StyleSheet.flatten(screen.getByLabelText('Message').props.style).borderColor).toBe(palettes.dark.onSurfaceVariant);

    fireEvent.changeText(screen.getByLabelText('Message'), 'Ready');
    expect(screen.UNSAFE_getByProps({ name: 'send' }).props.color).toBe(palettes.dark.onAction);

    rerender(
      <ThemeContext.Provider value="light">
        <ChatView {...chatProps} chatPartnerName="Alice" messages={[]} peer="peer-1" />
      </ThemeContext.Provider>,
    );
    fireEvent.changeText(screen.getByLabelText('Message'), '');
    expect(screen.UNSAFE_getByProps({ name: 'send' }).props.color).toBe(palettes.light.onSurfaceVariant);
    expect(StyleSheet.flatten(screen.getByLabelText('Message').props.style).borderColor).toBe(palettes.light.outline);
  });

  it('hardens Message Actions sheet with hidden icons, explicit labels, non-bouncing ScrollView, non-focusable backdrop, and optional Delete locally', async () => {
    renderChat([textMsg({ id: 'm-sheet', text: 'Sheet msg' })]);
    await longPress(screen.getByText('Sheet msg'));

    const backdrop = screen.getByRole('button', { name: 'Close actions' });
    expect(backdrop.props.tabIndex).toBe(-1);
    expect(backdrop.props.focusable).toBe(false);

    const copyBtn = screen.getByRole('button', { name: 'Copy text' });
    const replyBtn = screen.getByRole('button', { name: 'Reply' });
    const deleteBtn = screen.getByRole('button', { name: 'Delete locally' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    expect(copyBtn.props.accessibilityLabel).toBe('Copy text');
    expect(replyBtn.props.accessibilityLabel).toBe('Reply');
    expect(deleteBtn.props.accessibilityLabel).toBe('Delete locally');
    expect(cancelBtn.props.accessibilityLabel).toBe('Cancel');
    expect(StyleSheet.flatten(copyBtn.props.style).paddingVertical).toBe(12);

    const scrollView = copyBtn.parent!;
    expect(scrollView.type).toBe('ScrollView');
    expect(scrollView.props.bounces).toBe(false);

    for (const iconName of ['copy-outline', 'arrow-undo-outline', 'trash-outline']) {
      const icon = scrollView.findByProps({ name: iconName });
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(icon.props['aria-hidden']).toBe(true);
    }

    // Without onDeleteMessage, Delete locally is not rendered
    render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg({ id: 'm-nodel', text: 'No delete msg' })]}
        peer="peer-1"
      />,
    );
    await longPress(screen.getByText('No delete msg'));
    expect(screen.getByRole('button', { name: 'Copy text' })).toBeTruthy();
    expect(screen.queryByText('Delete locally')).toBeNull();
  });

  it('hides decorative Ionicons across ChatView controls and sets aria-busy on retrying text bubbles', async () => {
    let resolveRetry!: () => void;
    const onRetry = jest.fn(() => new Promise<void>((resolve) => { resolveRetry = resolve; }));
    renderChat(
      [textMsg({ id: 'm-dec', text: 'Retry icon check', isSent: true, failed: true })],
      { onRetry, onReadProtection: async () => false, onReadGrant: async () => false },
    );

    const bubble = () => screen.getByTestId('message-body-m-dec');
    expect(bubble().props['aria-busy']).toBe(false);
    fireEvent.press(bubble());
    expect(bubble().props['aria-busy']).toBe(true);
    await act(async () => { resolveRetry(); });
    expect(bubble().props['aria-busy']).toBe(false);

    // Open reply preview to render replyPreviewClose icon
    await longPress(screen.getByText(/Retry icon check/));
    await tap(screen.getByText('Reply'));

    for (const iconName of ['send', 'close']) {
      const icon = screen.UNSAFE_getByProps({ name: iconName });
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(icon.props['aria-hidden']).toBe(true);
    }

    // Open profile modal to verify edit-name pencil icon is hidden
    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    const pencil = screen.UNSAFE_getByProps({ name: 'pencil-outline' });
    expect(pencil.props.accessible).toBe(false);
    expect(pencil.props.accessibilityElementsHidden).toBe(true);
    expect(pencil.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(pencil.props['aria-hidden']).toBe(true);

    // On web, ellipsis-vertical options icon is rendered and hidden from assistive technology.
    Platform.OS = 'web';
    render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg({ id: 'm-web-dec', text: 'Web icon check' })]}
        peer="peer-1"
      />,
    );
    const ellipsis = screen.UNSAFE_getByProps({ name: 'ellipsis-vertical' });
    expect(ellipsis.props.accessible).toBe(false);
    expect(ellipsis.props.accessibilityElementsHidden).toBe(true);
    expect(ellipsis.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(ellipsis.props['aria-hidden']).toBe(true);
  });

  it('hardens Profile rename modal with savingRef double-submit guard, error clear on edit, safe-area insets, header role, and no Saving... swap', async () => {
    mockSafeAreaInsets = { top: 28, bottom: 34 };
    let rejectFirst!: (err: Error) => void;
    let resolveSecond!: () => void;
    const onRename = jest.fn()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecond = resolve; }));

    renderChat([textMsg()], {
      onRename,
      onReadProtection: async () => false,
      onReadGrant: async () => false,
    });

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    // Verify safe-area inset padding on profile modal ScrollView
    const profileModal = screen.UNSAFE_getAllByType('Modal' as any).find((m) => m.props.visible)!;
    const modalScroll = profileModal.findByType('ScrollView' as any);
    const scrollContentStyle = StyleSheet.flatten(modalScroll.props.contentContainerStyle);
    expect(scrollContentStyle.paddingTop).toBeGreaterThanOrEqual(28 + 16);
    expect(scrollContentStyle.paddingBottom).toBeGreaterThanOrEqual(34 + 16);

    await tap(screen.getByLabelText('Edit display name'));
    // Rename heading exposes accessibilityRole="header"
    expect(screen.getByRole('header', { name: 'Edit display name' })).toBeTruthy();

    const input = screen.getByLabelText('Contact name');
    fireEvent.changeText(input, 'Alicia');

    const saveBtn = () => screen.getByRole('button', { name: 'Save' });
    const cancelBtn = () => screen.getByRole('button', { name: 'Cancel' });
    expect(saveBtn().props.accessibilityState).toEqual({ disabled: false, busy: false });
    expect(cancelBtn().props.accessibilityState).toEqual({ disabled: false, busy: false });

    // Two synchronous presses in the same tick must invoke onRename only once (savingRef guard),
    // and never swap "Save" to "Saving...".
    act(() => {
      fireEvent.press(saveBtn());
      fireEvent.press(saveBtn());
    });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Save')).toBeTruthy();
    expect(screen.queryByText(/Saving/i)).toBeNull();
    expect(saveBtn().props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(cancelBtn().props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(saveBtn().props['aria-busy']).toBe(true);
    expect(cancelBtn().props['aria-busy']).toBe(true);

    // Reject -> shows alert error, editing input immediately clears renameError
    await act(async () => { rejectFirst(new Error('Name failed')); });
    expect(screen.getByRole('alert')).toHaveTextContent('Name failed');

    fireEvent.changeText(screen.getByLabelText('Contact name'), 'Alicia B');
    expect(screen.queryByRole('alert')).toBeNull();

    // Second save resolves -> returns to profile view
    fireEvent.press(saveBtn());
    expect(onRename).toHaveBeenCalledTimes(2);
    await act(async () => { resolveSecond(); });
    expect(screen.getByText('Verify safety number')).toBeTruthy();
  });

  it('applies soft grapheme limits with progressive disclosure, reserved supporting row, and 4-state ladder to Contact Rename', async () => {
    const onRename = jest.fn(async () => {});
    renderChat([textMsg()], {
      onRename,
      onReadProtection: async () => false,
      onReadGrant: async () => false,
    });

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    await tap(screen.getByLabelText('Edit display name'));

    const input = screen.getByLabelText('Contact name');
    const saveBtn = () => screen.getByRole('button', { name: 'Save' });
    expect(input.props.maxLength).toBeUndefined();
    expect(input.props.accessibilityHint).toBe(`Maximum ${PROFILE_LIMITS.displayName} characters`);
    expect(input.props['aria-invalid']).toBe(false);

    // Reserved supporting row below input with tabular-nums counter hidden from assistive tech when silent.
    const supportingRow = screen.getByTestId('contact-name-supporting-row');
    expect(StyleSheet.flatten(supportingRow.props.style).minHeight).toBeGreaterThanOrEqual(20);
    const field = supportingRow.parent!;
    let inputBranch = input;
    while (inputBranch.parent && inputBranch.parent !== field) {
      inputBranch = inputBranch.parent;
    }
    expect(inputBranch.parent).toBe(field);
    expect(field.children.indexOf(supportingRow)).toBeGreaterThan(field.children.indexOf(inputBranch));
    const hiddenCounter = screen.getByTestId('contact-name-counter', { includeHiddenElements: true });
    expect(StyleSheet.flatten(hiddenCounter.props.style).fontVariant).toEqual(['tabular-nums']);
    expect(hiddenCounter.props.accessibilityLiveRegion).toBeUndefined();
    expect(hiddenCounter.props['aria-live']).toBeUndefined();
    expect(hiddenCounter.props['aria-hidden']).toBe(true);
    expect(hiddenCounter.props.accessibilityElementsHidden).toBe(true);

    // 44 chars (<75% / 16 left): stays hidden while focused.
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'a'.repeat(44));
    expect(screen.queryByText(/left/)).toBeNull();
    expect(StyleSheet.flatten(input.props.style).borderColor).toBe(palettes.dark.primary);
    expect(saveBtn().props.disabled).toBe(false);

    // 45 chars (75% / 15 left): muted while focused, hidden when blurred.
    fireEvent.changeText(input, 'a'.repeat(45));
    const mutedCounter = screen.getByText('15 left');
    expect(StyleSheet.flatten(mutedCounter.props.style).color).toBe(palettes.dark.onSurfaceVariant);
    expect(mutedCounter.props.accessibilityLabel).toBe('15 characters remaining');
    expect(mutedCounter.props.accessibilityLiveRegion).toBeUndefined();
    fireEvent(input, 'blur');
    expect(screen.queryByText('15 left')).toBeNull();

    // 54 chars (6 left, last 10%): warning amber, focused border, valid.
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'a'.repeat(54));
    const warnCounter = screen.getByText('6 left');
    expect(StyleSheet.flatten(warnCounter.props.style).color).toBe(INPUT_WARNING_COLORS.dark);
    expect(StyleSheet.flatten(input.props.style).borderColor).toBe(palettes.dark.primary);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveBtn().props.disabled).toBe(false);

    // 60 chars (0 left): warning amber and valid, Save stays enabled, hides on blur.
    fireEvent.changeText(input, 'a'.repeat(60));
    const zeroCounter = screen.getByText('0 left');
    expect(StyleSheet.flatten(zeroCounter.props.style).color).toBe(INPUT_WARNING_COLORS.dark);
    expect(input.props['aria-invalid']).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveBtn().props.disabled).toBe(false);
    fireEvent(input, 'blur');
    expect(screen.queryByText('0 left')).toBeNull();

    // 63 chars (-3): keeps full pasted text, red counter + red border + leading alert + Save disabled even blurred.
    const overText = 'a'.repeat(63);
    fireEvent.changeText(input, overText);
    expect(input.props.value).toBe(overText);
    expect(input.props['aria-invalid']).toBe(true);
    const errorCounter = screen.getByText('-3');
    expect(StyleSheet.flatten(errorCounter.props.style).color).toBe(palettes.dark.errorText);
    expect(errorCounter.props.accessibilityLabel).toBe('3 characters over the 60-character limit');
    expect(StyleSheet.flatten(input.props.style).borderColor).toBe(palettes.dark.errorText);
    expect(screen.getByRole('alert')).toHaveTextContent('Display name must be 60 characters or less.');
    expect(saveBtn().props.disabled).toBe(true);
    expect(saveBtn().props.accessibilityState).toEqual({ disabled: true, busy: false });

    // Neither pressing Save nor submitting via keyboard bypasses the limit error.
    await tap(saveBtn());
    await act(async () => { fireEvent(input, 'submitEditing'); });
    expect(onRename).not.toHaveBeenCalled();

    // Grapheme clusters & trimmed whitespace: 60 emojis or padded 60 chars are valid; 61 emojis are over limit.
    fireEvent(input, 'focus');
    fireEvent.changeText(input, '🚆'.repeat(60));
    expect(screen.getByText('0 left')).toBeTruthy();
    expect(saveBtn().props.disabled).toBe(false);

    fireEvent.changeText(input, '👨‍👩‍👧‍👦'.repeat(61));
    expect(screen.getByText('-1')).toBeTruthy();
    expect(saveBtn().props.disabled).toBe(true);

    fireEvent.changeText(input, `  ${'a'.repeat(60)}  `);
    expect(screen.getByText('0 left')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveBtn().props.disabled).toBe(false);

    await tap(saveBtn());
    expect(onRename).toHaveBeenCalledWith(`  ${'a'.repeat(60)}  `);
  });

  it.each(['dark', 'light'] as ThemeMode[])('uses theme-matched amber warning and error colors in Contact Rename (%s mode)', async (mode) => {
    render(
      <ThemeContext.Provider value={mode}>
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={[textMsg()]}
          peer="peer-1"
          onReadProtection={async () => false}
          onReadGrant={async () => false}
        />
      </ThemeContext.Provider>,
    );
    await tap(screen.getByRole('button', { name: 'Open contact profile' }));
    await tap(screen.getByLabelText('Edit display name'));

    const input = screen.getByLabelText('Contact name');
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'a'.repeat(54));
    expect(StyleSheet.flatten(screen.getByText('6 left').props.style).color).toBe(INPUT_WARNING_COLORS[mode]);

    fireEvent.changeText(input, 'a'.repeat(62));
    expect(StyleSheet.flatten(screen.getByText('-2').props.style).color).toBe(palettes[mode].errorText);
    expect(StyleSheet.flatten(input.props.style).borderColor).toBe(palettes[mode].errorText);
  });

  it('tracks keyboard height and avoids keyboard occlusion in Contact Rename on both Android and iOS', async () => {
    mockSafeAreaInsets = { top: 28, bottom: 34 };
    const listeners: Record<string, Set<(event?: any) => void>> = {};
    const addListenerSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((event: string, listener: any) => {
      (listeners[event] ??= new Set()).add(listener);
      return {
        remove: () => {
          listeners[event]?.delete(listener);
        },
      } as any;
    });
    const emitKeyboard = (event: string, payload?: any) =>
      act(() => { listeners[event]?.forEach((fn) => fn(payload)); });

    try {
      // Android: keyboardDidShow/Hide + behavior="height" + upper-half alignment + dynamic paddingBottom.
      Platform.OS = 'android';
      const androidView = render(
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={[textMsg()]}
          peer="peer-1"
          onReadProtection={async () => false}
          onReadGrant={async () => false}
        />,
      );

      await tap(screen.getByRole('button', { name: 'Open contact profile' }));
      const profileScrollStyle = StyleSheet.flatten(screen.getByTestId('contact-modal-scroll').props.contentContainerStyle);
      expect(profileScrollStyle.justifyContent).toBe('center');
      expect(profileScrollStyle.paddingBottom).toBe(34 + 16);
      // Only ChatView's outer keyboardDidShow/Hide listeners are registered while on profile card.
      expect(listeners.keyboardDidShow?.size ?? 0).toBe(1);

      await tap(screen.getByLabelText('Edit display name'));
      expect(listeners.keyboardDidShow?.size).toBe(2);
      expect(listeners.keyboardDidHide?.size).toBe(2);
      expect(listeners.keyboardWillShow?.size ?? 0).toBe(0);

      const backdrop = () => screen.getByTestId('contact-modal-backdrop');
      const kav = () => screen.getByTestId('contact-modal-keyboard-avoiding');
      const modalScrollStyle = () => StyleSheet.flatten(screen.getByTestId('contact-modal-scroll').props.contentContainerStyle);
      expect(StyleSheet.flatten(backdrop().props.style).flex).toBe(1);
      expect(kav().props.behavior).toBeUndefined();
      expect(kav().props.enabled).toBe(false);
      expect(modalScrollStyle().justifyContent).toBe('center');
      expect(modalScrollStyle().paddingTop).toBe(28 + 16);
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16);

      emitKeyboard('keyboardDidShow', { endCoordinates: { height: 320 } });
      expect(kav().props.behavior).toBeUndefined();
      expect(kav().props.enabled).toBe(false);
      expect(modalScrollStyle().justifyContent).toBe('flex-start');
      expect(modalScrollStyle().paddingTop).toBe(28 + 24);
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16 + 320);

      emitKeyboard('keyboardDidHide');
      expect(kav().props.enabled).toBe(false);
      expect(modalScrollStyle().justifyContent).toBe('center');
      expect(modalScrollStyle().paddingTop).toBe(28 + 16);
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16);

      // Returning to profile removes rename keyboard listeners and restores centered layout.
      await tap(screen.getByRole('button', { name: 'Cancel' }));
      expect(listeners.keyboardDidShow?.size).toBe(1);
      expect(listeners.keyboardDidHide?.size).toBe(1);
      expect(modalScrollStyle().justifyContent).toBe('center');
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16);
      androidView.unmount();

      // iOS: registers keyboardWillShow/Hide AND keyboardDidShow/Hide + behavior="padding".
      Platform.OS = 'ios';
      const iosView = render(
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={[textMsg()]}
          peer="peer-1"
          onReadProtection={async () => false}
          onReadGrant={async () => false}
        />,
      );

      await tap(screen.getByRole('button', { name: 'Open contact profile' }));
      await tap(screen.getByLabelText('Edit display name'));
      expect(listeners.keyboardWillShow?.size).toBe(2);
      expect(listeners.keyboardWillHide?.size).toBe(2);
      expect(listeners.keyboardDidShow?.size).toBe(1);
      expect(listeners.keyboardDidHide?.size).toBe(1);

      expect(kav().props.behavior).toBe('padding');
      expect(kav().props.enabled).toBe(true);
      expect(modalScrollStyle().justifyContent).toBe('center');

      emitKeyboard('keyboardWillShow', { endCoordinates: { height: 336 } });
      expect(modalScrollStyle().justifyContent).toBe('flex-start');
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16 + 336);

      emitKeyboard('keyboardWillHide');
      expect(modalScrollStyle().justifyContent).toBe('center');
      expect(modalScrollStyle().paddingBottom).toBe(34 + 16);

      await tap(screen.getByRole('button', { name: 'Cancel' }));
      expect(listeners.keyboardDidShow?.size ?? 0).toBe(0);
      expect(listeners.keyboardWillShow?.size).toBe(1);
      iosView.unmount();
    } finally {
      addListenerSpy.mockRestore();
    }
  });

  it('places selectable @username inside Identity Hero and orders Contact Info sections Hero -> Messaging -> Privacy and security -> Danger zone', async () => {
    const onReadBlocked = jest.fn(async () => []);
    const onBlockContact = jest.fn(async () => {});
    const onUnblockContact = jest.fn(async () => {});
    const onClearChat = jest.fn();
    const onDeleteChat = jest.fn();
    const { rerender } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        username="alice_handle"
        messages={[textMsg()]}
        peer="peer-1"
        onReadProtection={async () => true}
        onReadGrant={async () => true}
      />,
    );

    await tap(screen.getByRole('button', { name: 'Open contact profile' }));

    const hero = screen.getByTestId('contact-identity-hero');
    const messaging = screen.getByTestId('contact-messaging-section');
    const security = screen.getByTestId('contact-security-section');
    expect(screen.queryByTestId('contact-danger-section')).toBeNull();

    // @username sits inside Identity Hero, directly under nickname, selectable with explicit accessibilityLabel.
    const handle = screen.getByLabelText('Username @alice_handle');
    expect(handle.props.selectable).toBe(true);
    expect(handle).toHaveTextContent('@alice_handle');
    expect(hero.findByProps({ accessibilityLabel: 'Username @alice_handle' })).toBeTruthy();

    // Verify clean top-to-bottom section order inside the profile card.
    const card = hero.parent!;
    const cardChildren = card.children.filter((c: any) => typeof c === 'object' && c?.props?.testID);
    expect(cardChildren.map((c: any) => c.props.testID)).toEqual([
      'contact-identity-hero',
      'contact-messaging-section',
      'contact-security-section',
    ]);
    expect(messaging.findByProps({ accessibilityRole: 'header' })).toHaveTextContent('Messaging');
    expect(security.findByProps({ accessibilityRole: 'header' })).toHaveTextContent('Privacy and security');

    // When danger callbacks are provided, Danger zone renders isolated at the bottom.
    await act(async () => {
      rerender(
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          username="alice_handle"
          messages={[textMsg()]}
          peer="peer-1"
          onReadProtection={async () => true}
          onReadGrant={async () => true}
          onReadBlocked={onReadBlocked}
          onBlockContact={onBlockContact}
          onUnblockContact={onUnblockContact}
          onClearChat={onClearChat}
          onDeleteChat={onDeleteChat}
        />,
      );
    });

    const danger = screen.getByTestId('contact-danger-section');
    const updatedCardChildren = danger.parent!.children.filter((c: any) => typeof c === 'object' && c?.props?.testID);
    expect(updatedCardChildren.map((c: any) => c.props.testID)).toEqual([
      'contact-identity-hero',
      'contact-messaging-section',
      'contact-security-section',
      'contact-danger-section',
    ]);
    expect(danger.findByProps({ accessibilityRole: 'header' })).toHaveTextContent('Danger zone');

    const blockText = screen.getByText('Block Alice');
    expect(StyleSheet.flatten(blockText.props.style).color).toBe(palettes.dark.errorText);
    await tap(screen.getByRole('button', { name: 'Block Alice' }));
    expect(screen.getByRole('header', { name: 'Block Alice?' })).toBeTruthy();
    expect(onBlockContact).not.toHaveBeenCalled();
    await tap(screen.getByRole('button', { name: 'Block' }));
    expect(onBlockContact).toHaveBeenCalledTimes(1);
    expect(onBlockContact).toHaveBeenCalledWith('peer-1');
  });

  it.each<[string, ChatMessage, string]>([
    ['pending text', textMsg({ id: 's-pending', text: 'Sending text', isSent: true, pending: true }), 'Cancel sending'],
    ['uploading photo', photoMsg({ id: 's-up', photo: { state: 'uploading', transfer: 't-up' } }), 'Cancel sending'],
    ['queued photo', photoMsg({ id: 's-q', photo: { state: 'queued', transfer: 't-q' } }), 'Cancel sending'],
    ['held text', textMsg({ id: 's-held', text: 'Held text', isSent: true, held: true }), 'Delete unsent message'],
    ['failed text', textMsg({ id: 's-fail', text: 'Failed text', isSent: true, failed: true }), 'Delete unsent message'],
    ['deliveryDenied text', textMsg({ id: 's-denied', text: 'Denied text', isSent: true, failed: true, failureReason: 'deliveryDenied' }), 'Delete unsent message'],
    ['cancelled text', textMsg({ id: 's-cancel', text: 'Cancelled text', isSent: true, cancelled: true }), 'Delete unsent message'],
    ['not sent textOutcome', textMsg({ id: 's-notsent', text: 'Not sent text', isSent: true, textOutcome: 'not sent' }), 'Delete unsent message'],
    ['failed photo', photoMsg({ id: 's-pfail', photo: { state: 'failed', transfer: 't-pf' } }), 'Delete unsent message'],
    ['cancelled photo', photoMsg({ id: 's-pcancel', photo: { state: 'cancelled', transfer: 't-pc' } }), 'Delete unsent message'],
    ['permissionRequired photo', photoMsg({ id: 's-pperm', photo: { state: 'permissionRequired', transfer: 't-pp' } }), 'Delete unsent message'],
    ['delivered sent text', textMsg({ id: 's-deliv', text: 'Delivered text', isSent: true }), 'Delete locally'],
    ['uncertain sent text', textMsg({ id: 's-unc', text: 'Uncertain text', isSent: true, textOutcome: 'delivery uncertain' }), 'Delete locally'],
    ['delivered photo', photoMsg({ id: 's-pdeliv', photo: { state: 'delivered', transfer: 't-pd' } }), 'Delete locally'],
    ['expired photo', photoMsg({ id: 's-pexp', photo: { state: 'expired', transfer: 't-pe' } }), 'Delete locally'],
    ['received text', textMsg({ id: 's-in', text: 'Incoming text', isSent: false }), 'Delete locally'],
  ])('uses state-accurate delete label for %s (%s)', async (_desc, msg, expectedLabel) => {
    const onDeleteMessage = jest.fn(async () => {});
    renderChat([msg], { onDeleteMessage });
    if (msg.photo) await act(async () => {});

    await longPress(screen.getByTestId(`message-gutter-${msg.id}`, { includeHiddenElements: true }));
    const deleteBtn = screen.getByRole('button', { name: expectedLabel });
    expect(deleteBtn).toBeTruthy();
    expect(screen.getByText(expectedLabel)).toBeTruthy();

    await tap(deleteBtn);
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', msg.id);
  });
});

describe('ChatOverview search', () => {
  const renderSearch = () => render(
    <ChatOverview
      chats={[sampleChat, { ...sampleChat, uuid: 'peer-2', name: 'Bob', username: 'robert' }]}
      isAddingChat={false}
      onAddingChatChange={jest.fn()}
      onAddChat={jest.fn()}
      onOpenSettings={jest.fn()}
      onOpenProfile={jest.fn()}
    />,
  );

  it('filters by name or username and restores the list when the query is cleared', async () => {
    renderSearch();
    const search = screen.getByLabelText('Search chats');
    const clear = () => screen.queryByRole('button', { name: 'Clear search' });
    expect(clear()).toBeNull();

    fireEvent.changeText(search, ' ALICE ');
    expect(screen.getByText('Alice')).toBeVisible();
    expect(screen.queryByText('Bob')).toBeNull();

    fireEvent.changeText(search, 'OBERT');
    expect(screen.getByText('Bob')).toBeVisible();
    expect(screen.queryByText('Alice')).toBeNull();

    fireEvent.changeText(search, 'missing');
    expect(screen.getByText('No matching chats')).toBeVisible();
    await tap(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveDisplayValue('');
    expect(clear()).toBeNull();
    expect(screen.getByText('Alice')).toBeVisible();
    expect(screen.getByText('Bob')).toBeVisible();
  });

  it('keeps full touch targets and gives the input more room at 320 dp with 2× text', () => {
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    const dimensions = jest.spyOn(native, 'useWindowDimensions');
    try {
      dimensions.mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
      renderSearch();
      const search = screen.getByPlaceholderText('Search chats');
      const inputStyle = StyleSheet.flatten(search.props.style);
      expect(inputStyle).toMatchObject({ minHeight: 48, flex: 1, minWidth: 0 });
      expect(inputStyle.height).toBeUndefined();
      expect(search).toHaveProp('allowFontScaling', true);
      expect(screen.UNSAFE_queryAllByProps({ name: 'search' })).toHaveLength(0);

      fireEvent.changeText(search, 'robert');
      const clear = screen.getByRole('button', { name: 'Clear search' });
      expect(clear).toHaveStyle({ minHeight: 48, width: 48, flexShrink: 0 });
      expect(screen.getByText('Bob')).toBeVisible();
    } finally {
      dimensions.mockRestore();
    }
  });
});

describe('ChatOverview chat management', () => {
  it('opens options for the selected chat without opening the conversation', async () => {
    const bob = { ...sampleChat, uuid: 'peer-2', name: 'Bob', username: 'robert' };
    const onChatPress = jest.fn();
    render(
      <ChatOverview
        chats={[sampleChat, bob]}
        isAddingChat={false}
        onAddingChatChange={jest.fn()}
        onAddChat={jest.fn()}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
        onChatPress={onChatPress}
      />,
    );

    const options = screen.getByRole('button', { name: 'Chat options for Bob' });
    expect(options).toHaveStyle({ width: 48, minHeight: 48 });
    await tap(options);
    expect(screen.getAllByText('Bob')).toHaveLength(2);
    expect(screen.getByText('Delete chat')).toBeVisible();
    expect(onChatPress).not.toHaveBeenCalled();

    await tap(screen.getByText('Cancel'));
    await tap(screen.getByText('Bob'));
    expect(onChatPress).toHaveBeenCalledTimes(1);
    expect(onChatPress).toHaveBeenCalledWith(bob);
    expect(screen.queryByText('Delete chat')).toBeNull();
  });

  it('dismisses the chat options sheet with VoiceOver escape', async () => {
    const onClearChat = jest.fn();
    const onDeleteChat = jest.fn();
    render(
      <ChatOverview
        chats={[sampleChat]}
        isAddingChat={false}
        onAddingChatChange={jest.fn()}
        onAddChat={jest.fn()}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
        onClearChat={onClearChat}
        onDeleteChat={onDeleteChat}
      />,
    );

    await tap(screen.getByRole('button', { name: 'Chat options for Alice' }));
    fireEvent(screen.getByText('Clear chat history'), 'accessibilityEscape');
    expect(screen.queryByText('Clear chat history')).toBeNull();
    expect(onClearChat).not.toHaveBeenCalled();
    expect(onDeleteChat).not.toHaveBeenCalled();
  });

  it('long-pressing a chat row opens management sheet and requires confirmation for Clear and Delete', async () => {
    const onClearChat = jest.fn(async () => {});
    const onDeleteChat = jest.fn(async () => {});
    const view = (covered: boolean) => (
      <ScreenPrivacy covered={covered}>
        <ChatOverview
          chats={[sampleChat]}
          isAddingChat={false}
          onAddingChatChange={() => {}}
          onAddChat={async () => {}}
          onOpenSettings={() => {}}
          onOpenProfile={() => {}}
          onClearChat={onClearChat}
          onDeleteChat={onDeleteChat}
        />
      </ScreenPrivacy>
    );
    const { rerender } = render(view(false));

    await longPress(screen.getByText('Alice'));
    expect(screen.getByText('Clear chat history')).toBeTruthy();
    expect(screen.getByText('Delete chat')).toBeTruthy();
    expect(screen.getByText('Cancel')).toBeTruthy();

    await tap(screen.getByText('Clear chat history'));
    expect(onClearChat).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.getByText(/Remove all messages in your chat with Alice/)).toBeTruthy();
    rerender(view(true));
    expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
    rerender(view(false));
    await tap(screen.getByText('Clear'));
    expect(onClearChat).toHaveBeenCalledWith(sampleChat);

    await longPress(screen.getByText('Alice'));
    await tap(screen.getByText('Delete chat'));
    expect(screen.getByText(/Delete your chat with Alice/)).toBeTruthy();
    await tap(screen.getByText('Cancel'));
    expect(onDeleteChat).not.toHaveBeenCalled();
    await longPress(screen.getByText('Alice'));
    await tap(screen.getByText('Delete chat'));
    expect(Alert.alert).not.toHaveBeenCalled();
    await tap(screen.getByText('Delete'));
    expect(onDeleteChat).toHaveBeenCalledWith(sampleChat);
  });

  it('positions chat-review-overlay below dynamically measured ChatHeader height and keeps button role when pending snapshot arrives mid-retry', async () => {
    let resolveRetry!: () => void;
    const onRetry = jest.fn(() => new Promise<void>((resolve) => { resolveRetry = resolve; }));
    const failed = textMsg({ id: 'm-retry', text: 'Retry me', isSent: true, failed: true });
    const { rerender } = render(
      <ThemeContext.Provider value="dark">
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          username="alice_long"
          messages={[failed]}
          peer="peer-1"
          onRetry={onRetry}
          trust={{ ...chatProps.trust, isRequired: true }}
        />
      </ThemeContext.Provider>,
    );

    const header = screen.getByTestId('mock-chat-header');
    act(() => {
      header.props.onLayout?.({ nativeEvent: { layout: { height: 96 } } });
    });
    const overlayStyle = StyleSheet.flatten(screen.getByTestId('chat-review-overlay').props.style);
    expect(overlayStyle.top).toBe(96);

    const bubble = screen.getByRole('button', { name: /Retry me/ });
    act(() => { fireEvent.press(bubble); });
    // Simulate Messenger emitting pending: true before onRetry resolves.
    rerender(
      <ThemeContext.Provider value="dark">
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          username="alice_long"
          messages={[{ ...failed, failed: false, pending: true }]}
          peer="peer-1"
          onRetry={onRetry}
          trust={{ ...chatProps.trust, isRequired: true }}
        />
      </ThemeContext.Provider>,
    );
    const midRetry = screen.getByRole('button', { name: /Retry me/ });
    expect(midRetry.props.disabled).toBe(true);
    expect(midRetry.props.accessibilityRole).toBe('button');
    expect(midRetry.props['aria-busy']).toBe(true);

    await act(async () => { resolveRetry(); });
  });
});

describe('ChatView Contact Info blocking and in-chat banner', () => {
  it.each(['dark', 'light'] as const)(
    'isolates Block <contact> in bottom Danger Zone with static error red in %s mode and confirms via PrivacyModal',
    async (mode) => {
      const colors = palettes[mode];
      const onReadBlocked = jest.fn(async () => []);
      const onBlockContact = jest.fn(async () => {});
      const onUnblockContact = jest.fn(async () => {});
      const view = (covered: boolean) => (
        <ThemeContext.Provider value={mode}>
          <ScreenPrivacy covered={covered}>
            <ChatView
              {...chatProps}
              chatPartnerName="Alice"
              username="alice"
              messages={[textMsg()]}
              peer="peer-1"
              onReadProtection={async () => true}
              onReadGrant={async () => true}
              onReadBlocked={onReadBlocked}
              onBlockContact={onBlockContact}
              onUnblockContact={onUnblockContact}
            />
          </ScreenPrivacy>
        </ThemeContext.Provider>
      );

      const { rerender } = render(view(false));
      await act(async () => {});
      expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();

      await tap(screen.getByLabelText('Open contact profile'));
      const dangerZone = screen.getByTestId('contact-danger-zone');
      const dangerStyle = StyleSheet.flatten(dangerZone.props.style);
      expect(dangerStyle.borderTopWidth).toBeGreaterThan(0);
      expect(dangerStyle.borderWidth).toBeUndefined();
      expect(dangerStyle.borderBottomWidth).toBeUndefined();
      expect(dangerStyle.borderLeftWidth).toBeUndefined();
      expect(dangerStyle.borderRightWidth).toBeUndefined();
      expect(dangerStyle.borderRadius).toBeUndefined();
      expect(dangerStyle.backgroundColor).toBeUndefined();
      expect(dangerStyle.alignSelf).toBe('stretch');
      expect(dangerStyle.alignItems).toBe('stretch');

      const blockBtn = screen.getByRole('button', { name: 'Block Alice' });
      const blockLabelStyle = StyleSheet.flatten(screen.getByText('Block Alice').props.style);
      expect(blockLabelStyle.color).toBe(colors.errorText);
      const blockBoxStyle = StyleSheet.flatten(blockBtn.children[0] && typeof blockBtn.children[0] === 'object' ? (blockBtn.children[0] as any).props.style : {});
      expect(blockBoxStyle.minHeight).toBe(48);
      expect(blockBoxStyle.borderWidth).toBe(1);
      expect(blockBoxStyle.borderColor).toBe(colors.error);

      // Delivery permission action stays neutral (never error red) while unblocked.
      const stopLabelStyle = StyleSheet.flatten(screen.getByText('Stop allowing messages').props.style);
      expect(stopLabelStyle.color).not.toBe(colors.error);
      expect(stopLabelStyle.color).not.toBe(colors.errorText);
      expect(screen.queryByTestId('contact-blocked-grant-status')).toBeNull();

      // Tapping Block Alice opens confirmation inside PrivacyModal (never Alert.alert).
      await tap(blockBtn);
      expect(Alert.alert).not.toHaveBeenCalled();
      expect(onBlockContact).not.toHaveBeenCalled();
      expect(screen.getByRole('header', { name: 'Block Alice?' })).toBeTruthy();
      expect(screen.queryByText(/are you sure/i)).toBeNull();
      expect(screen.getByText(/won’t be able to send you messages or future contact requests/i)).toBeTruthy();
      expect(screen.getByText(/existing chat stays on this device/i)).toBeTruthy();
      expect(screen.getByText(/Settings → Blocked contacts/i)).toBeTruthy();

      // Confirm button in Block dialog uses static error red.
      expect(StyleSheet.flatten(screen.getByText('Block').props.style).color).toBe(colors.errorText);

      // ScreenPrivacy covers the confirmation PrivacyModal.
      rerender(view(true));
      expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
      rerender(view(false));

      // Cancel returns to Contact Info without blocking.
      await tap(screen.getByRole('button', { name: 'Cancel' }));
      expect(onBlockContact).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Block Alice' })).toBeTruthy();

      // Confirming Block replaces DeliveryGrantControl with a calm status message, removes any standalone
      // "Blocked" note, and flips Danger Zone to a clean full-width neutral Unblock Alice button.
      await tap(screen.getByRole('button', { name: 'Block Alice' }));
      await tap(screen.getByRole('button', { name: 'Block' }));
      expect(onBlockContact).toHaveBeenCalledTimes(1);
      expect(onBlockContact).toHaveBeenCalledWith('peer-1');

      const blockedStatus = screen.getByTestId('contact-blocked-grant-status');
      expect(blockedStatus).toHaveTextContent('Blocked — unblock to manage messaging permissions.');
      expect(blockedStatus.props.accessibilityLiveRegion).toBe('polite');
      expect(StyleSheet.flatten(blockedStatus.props.style).color).toBe(colors.onSurfaceVariant);
      expect(screen.queryByText('Allow messages from Alice')).toBeNull();
      expect(screen.queryByText('Stop allowing messages')).toBeNull();
      expect(screen.queryByText('Request to message')).toBeNull();
      expect(screen.queryByText('Can message you')).toBeNull();
      expect(screen.queryByText('Cannot message you')).toBeNull();
      expect(screen.queryByText('Blocked')).toBeNull();

      const unblockProfileBtn = screen.getByRole('button', { name: 'Unblock Alice' });
      expect(unblockProfileBtn).toBeTruthy();
      const unblockBoxStyle = StyleSheet.flatten(
        unblockProfileBtn.children[0] && typeof unblockProfileBtn.children[0] === 'object'
          ? (unblockProfileBtn.children[0] as any).props.style
          : {},
      );
      expect(unblockBoxStyle.minHeight).toBe(48);
      expect(unblockBoxStyle.backgroundColor).toBe(colors.surfaceContainerHigh);
      expect(unblockBoxStyle.borderWidth).toBeUndefined();
      const unblockLabelColor = StyleSheet.flatten(screen.getByText('Unblock Alice').props.style).color;
      expect(unblockLabelColor).toBe(colors.onSurface);
      expect(unblockLabelColor).not.toBe(colors.errorText);
      expect(unblockLabelColor).not.toBe(colors.error);

      // Closing Contact Info shows the subtle in-chat blocked banner with Unblock action.
      await tap(screen.getByText('Close'));
      expect(screen.getByTestId('chat-blocked-banner')).toBeTruthy();
      expect(screen.getByText('You blocked Alice. They can’t message you.')).toBeTruthy();

      // Unblocking from the in-chat banner opens neutral confirmation and clears the banner.
      await tap(screen.getByTestId('chat-blocked-banner-unblock'));
      expect(screen.getByRole('header', { name: 'Unblock Alice?' })).toBeTruthy();
      expect(screen.getByText(/still needs your permission to message a protected inbox/i)).toBeTruthy();
      expect(StyleSheet.flatten(screen.getByText('Unblock').props.style).color).toBe(colors.onAction);

      await tap(screen.getByRole('button', { name: 'Unblock' }));
      expect(onUnblockContact).toHaveBeenCalledTimes(1);
      expect(onUnblockContact).toHaveBeenCalledWith('peer-1');
      expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();
      expect(screen.queryByText('Unblock Alice?')).toBeNull();

      // Reopening Contact Info restores DeliveryGrantControl and Block Alice.
      await tap(screen.getByLabelText('Open contact profile'));
      expect(screen.queryByTestId('contact-blocked-grant-status')).toBeNull();
      expect(screen.getByText('Stop allowing messages')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Block Alice' })).toBeTruthy();
    },
  );

  it('hides DeliveryGrantControl when already blocked and restores it after unblocking from Contact Info', async () => {
    const onReadGrant = jest.fn(async () => false);
    const onReadBlocked = jest.fn(async () => [{ senderId: 'peer-1', username: 'alice' }]);
    const onBlockContact = jest.fn(async () => {});
    const onUnblockContact = jest.fn(async () => {});

    renderChat([textMsg()], {
      onReadProtection: async () => true,
      onReadGrant,
      onReadBlocked,
      onBlockContact,
      onUnblockContact,
    });
    await act(async () => {});

    await tap(screen.getByLabelText('Open contact profile'));
    expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();
    expect(screen.queryByText('Allow messages from Alice')).toBeNull();
    expect(screen.queryByText('Stop allowing messages')).toBeNull();
    expect(screen.queryByText('Request to message')).toBeNull();
    expect(screen.queryByText('Can message you')).toBeNull();
    expect(screen.queryByText('Cannot message you')).toBeNull();
    expect(screen.queryByText('Blocked')).toBeNull();
    expect(onReadGrant).not.toHaveBeenCalled();

    await tap(screen.getByRole('button', { name: 'Unblock Alice' }));
    await tap(screen.getByRole('button', { name: 'Unblock' }));
    expect(onUnblockContact).toHaveBeenCalledWith('peer-1');
    expect(screen.queryByText('Blocked — unblock to manage messaging permissions.')).toBeNull();
    expect(screen.getByText('Allow messages from Alice')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Block Alice' })).toBeTruthy();
    expect(onReadGrant).toHaveBeenCalledTimes(1);
    expect(onReadGrant).toHaveBeenCalledWith('peer-1');
  });

  it('re-syncs blockState after onSetGrant succeeds so Contact Info cannot drift into contradictory Blocked + Allowed state', async () => {
    // Part 1: server reports the peer was blocked externally when onSetGrant completes -> flips to blocked UI.
    const onReadBlocked = jest.fn<Promise<{ senderId: string; username: string }[]>, []>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ senderId: 'peer-1', username: 'alice' }]);
    const onSetGrant = jest.fn(async () => {});
    const { unmount } = render(
      <ChatView
        {...chatProps}
        chatPartnerName="Alice"
        messages={[textMsg()]}
        peer="peer-1"
        onReadProtection={async () => true}
        onReadGrant={async () => false}
        onSetGrant={onSetGrant}
        onReadBlocked={onReadBlocked}
        onBlockContact={jest.fn(async () => {})}
        onUnblockContact={jest.fn(async () => {})}
      />,
    );
    await act(async () => {});

    await tap(screen.getByLabelText('Open contact profile'));
    expect(screen.getByText('Allow messages from Alice')).toBeTruthy();
    await tap(screen.getByText('Allow messages from Alice'));

    expect(onSetGrant).toHaveBeenCalledWith('peer-1', true);
    expect(onReadBlocked).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();
    expect(screen.queryByText('Can message you')).toBeNull();
    expect(screen.queryByText('Stop allowing messages')).toBeNull();
    expect(screen.getByRole('button', { name: 'Unblock Alice' })).toBeTruthy();
    unmount();

    // Part 2: an in-flight onSetGrant resolves after an earlier read briefly reported blocked -> clears stale blocked state.
    let resolveInitialBlocked!: (rows: { senderId: string; username: string }[]) => void;
    let resolveSetGrant!: () => void;
    const onReadBlockedRace = jest.fn<Promise<{ senderId: string; username: string }[]>, []>()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInitialBlocked = resolve; }))
      .mockResolvedValueOnce([]);
    const onSetGrantRace = jest.fn(() => new Promise<void>((resolve) => { resolveSetGrant = resolve; }));

    renderChat([textMsg()], {
      onReadProtection: async () => true,
      onReadGrant: async () => false,
      onSetGrant: onSetGrantRace,
      onReadBlocked: onReadBlockedRace,
      onBlockContact: jest.fn(async () => {}),
      onUnblockContact: jest.fn(async () => {}),
    });

    await tap(screen.getByLabelText('Open contact profile'));
    expect(screen.getByText('Allow messages from Alice')).toBeTruthy();

    // Start onSetGrant while initial block read is still in flight.
    act(() => { fireEvent.press(screen.getByText('Allow messages from Alice')); });
    expect(onSetGrantRace).toHaveBeenCalledWith('peer-1', true);

    // Earlier block read returns stale blocked state.
    await act(async () => { resolveInitialBlocked([{ senderId: 'peer-1', username: 'alice' }]); });
    expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();

    // Grant write completes and triggers post-grant re-sync returning [] -> clears stale blocked state.
    await act(async () => { resolveSetGrant(); });
    expect(onReadBlockedRace).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Blocked — unblock to manage messaging permissions.')).toBeNull();
    expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();
    expect(screen.getByRole('button', { name: 'Block Alice' })).toBeTruthy();
  });

  it('guards double-taps, locks dismissal while mutating, and recovers cleanly from network failure', async () => {
    let rejectBlock!: (e: Error) => void;
    let resolveUnblock!: () => void;
    const onReadBlocked = jest.fn<Promise<{ senderId: string; username: string }[]>, []>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ senderId: 'peer-1', username: 'alice' }]);
    const onBlockContact = jest.fn(() => new Promise<void>((_res, rej) => { rejectBlock = rej; }));
    const onUnblockContact = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise<void>((res) => { resolveUnblock = res; }));

    renderChat([textMsg()], {
      onReadProtection: async () => true,
      onReadGrant: async () => false,
      onReadBlocked,
      onBlockContact,
      onUnblockContact,
    });
    await act(async () => {});

    await tap(screen.getByLabelText('Open contact profile'));
    await tap(screen.getByRole('button', { name: 'Block Alice' }));

    const blockConfirm = () => screen.getByRole('button', { name: 'Block' });
    const cancelBtn = () => screen.getByRole('button', { name: 'Cancel' });
    act(() => {
      fireEvent.press(blockConfirm());
      fireEvent.press(blockConfirm());
    });
    expect(onBlockContact).toHaveBeenCalledTimes(1);
    expect(blockConfirm()).toBeBusy();
    expect(cancelBtn()).toBeDisabled();

    // Escape / Cancel cannot dismiss while blocking is in flight.
    fireEvent(screen.getByText('Block Alice?'), 'accessibilityEscape');
    expect(screen.getByText('Block Alice?')).toBeTruthy();

    // Failed block returns to Contact Info with unknown status + read-only retry.
    await act(async () => { rejectBlock(new Error('lost response')); });
    const statusAlert = screen.getByText('Could not confirm block status.');
    expect(statusAlert.props.accessibilityRole).toBe('alert');
    expect(screen.queryByRole('button', { name: 'Block Alice' })).toBeNull();

    // Re-checking discovers the server did record the block.
    await tap(screen.getByRole('button', { name: 'Check block status again' }));
    expect(screen.getByRole('button', { name: 'Unblock Alice' })).toBeTruthy();

    // Close and test failed unblock from banner shows inline alert, then retry succeeds.
    await tap(screen.getByText('Close'));
    await tap(screen.getByTestId('chat-blocked-banner-unblock'));
    await tap(screen.getByRole('button', { name: 'Unblock' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Could not confirm unblocking Alice/i);

    act(() => { fireEvent.press(screen.getByRole('button', { name: 'Unblock' })); });
    await act(async () => { resolveUnblock(); });
    expect(screen.queryByText('Unblock Alice?')).toBeNull();
    expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();
  });

  it.each([404, 405, 501])('handles HTTP %i gracefully when reading or writing block state on older relays', async (status) => {
    const onReadBlocked = jest.fn(async () => { throw new ApiError(status, 'Not implemented'); });
    const onBlockContact = jest.fn(async () => {});
    const onUnblockContact = jest.fn(async () => {});

    renderChat([textMsg()], {
      onReadProtection: async () => true,
      onReadGrant: async () => false,
      onReadBlocked,
      onBlockContact,
      onUnblockContact,
    });
    await act(async () => {});

    expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();
    await tap(screen.getByLabelText('Open contact profile'));
    expect(screen.getByText('Blocking is not available on this relay.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Block Alice' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Unblock Alice' })).toBeNull();
  });

  it.each([404, 405, 501])('transitions to unsupported gracefully if Block mutation itself returns HTTP %i', async (status) => {
    const onReadBlocked = jest.fn(async () => []);
    const onBlockContact = jest.fn(async () => { throw new ApiError(status, 'Not supported'); });
    const onUnblockContact = jest.fn(async () => {});

    renderChat([textMsg()], {
      onReadProtection: async () => true,
      onReadGrant: async () => false,
      onReadBlocked,
      onBlockContact,
      onUnblockContact,
    });
    await act(async () => {});

    await tap(screen.getByLabelText('Open contact profile'));
    await tap(screen.getByRole('button', { name: 'Block Alice' }));
    await tap(screen.getByRole('button', { name: 'Block' }));
    expect(screen.getByText('Blocking is not available on this relay.')).toBeTruthy();
    expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();
  });
});
