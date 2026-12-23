import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Platform, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import ChatView from '../src/views/ChatView';
import ChatOverview, { type Chat } from '../src/views/ChatOverview';
import { ScreenPrivacy } from '../src/components/ScreenPrivacy';
import { ApiError } from '../src/service/api';
import type { ChatMessage } from '../src/service/Messenger';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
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
      author: 'Alice',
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
      author: 'You',
      snippet: 'Photo',
    });

    await longPress(bubble);
    await tap(screen.getByText('Delete locally'));
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', 'p1');
  });

  it('provides a focusable Message options button on text rows without triggering retry', async () => {
    const onRetry = jest.fn(async () => {});
    renderChat([textMsg({ id: 'm-opt', text: 'Failed msg', isSent: true, failed: true })], { onRetry });

    const optionsButton = screen.getByRole('button', { name: 'Message options' });
    await tap(optionsButton);

    expect(onRetry).not.toHaveBeenCalled();
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();
  });

  it('provides a focusable Message options button on photo rows without opening the photo viewer', async () => {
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
    const bubble = screen.getByTestId('message-row-m-a11y').findByType('Pressable' as any);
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
    const bubble = screen.getByTestId('message-row-m-a11y-held').findByType('Pressable' as any);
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

    const bubble = () => screen.getByTestId('message-row-m-retry').findByType('Pressable' as any);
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

    const bubble = () => screen.getByTestId('message-row-m-exact').findByType('Pressable' as any);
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
    expect(screen.getByText('Safety number')).toBeTruthy();

    await tap(screen.getByLabelText('Edit display name'));
    expect(screen.getByLabelText('Contact name')).toBeTruthy();

    // Escape from rename steps back to profile card.
    fireEvent(screen.getByLabelText('Contact name'), 'accessibilityEscape');
    expect(screen.queryByLabelText('Contact name')).toBeNull();
    expect(screen.getByText('Safety number')).toBeTruthy();

    // Escape from profile closes the modal completely.
    fireEvent(screen.getByText('Safety number'), 'accessibilityEscape');
    expect(screen.queryByText('Safety number')).toBeNull();
  });

  it('defers opening the identity modal until Profile modal onDismiss on iOS, opens directly on Android, and centers Compare security codes', async () => {
    const onCompare = jest.fn(async () => ({
      peer: 'peer-1',
      ownFingerprint: '11111 22222',
      fingerprint: '33333 44444',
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
    const compareButton = screen.getByLabelText('Compare security codes');
    expect(StyleSheet.flatten(compareButton.props.style).alignSelf).toBe('center');

    // Find the currently visible Profile Modal before dismissing it
    const profileModal = screen.UNSAFE_getAllByType('Modal' as any).find((m) => m.props.visible);
    expect(profileModal).toBeDefined();

    await tap(compareButton);
    // Profile modal closed, identity modal NOT yet open on iOS!
    expect(screen.queryByText('Safety number')).toBeNull();
    expect(onCompare).not.toHaveBeenCalled();
    expect(screen.queryByText('Codes match — verify')).toBeNull();

    // Once iOS finishes dismissing the Profile modal, onDismiss opens the identity modal.
    await act(async () => {
      profileModal!.props.onDismiss?.();
    });
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Codes match — verify')).toBeTruthy();

    // Closing identity modal and later closing profile normally must NOT re-open identity modal on onDismiss.
    await tap(screen.getByText('Not now'));
    expect(screen.queryByText('Codes match — verify')).toBeNull();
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
    await tap(screen.getByLabelText('Compare security codes'));
    expect(screen.queryByText('Safety number')).toBeNull();
    expect(onCompare).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Codes match — verify')).toBeTruthy();
  });

  it('remounts IdentityReview when peer changes so stale mismatch notices cannot leak between peers', async () => {
    const onCompare = jest.fn(async () => ({
      peer: 'peer-1',
      ownFingerprint: '11111 22222',
      fingerprint: '33333 44444',
      revision: 1,
      heldIds: [],
    }));
    const onMismatch = jest.fn(async () => {});
    const trust = { ...chatProps.trust, onCompare, onMismatch };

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
    await tap(await screen.findByText('Codes don’t match'));
    expect(onMismatch).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Contact marked unverified. Reach out another way before sending.')).toBeTruthy();

    rerender(
      <ChatView
        {...chatProps}
        chatPartnerName="Bob"
        messages={[textMsg({ id: 'm-bob', text: 'Hi from Bob' })]}
        peer="peer-2"
        trust={trust}
      />,
    );
    expect(screen.queryByText('Contact marked unverified. Reach out another way before sending.')).toBeNull();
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

    const bubble = () => screen.getByTestId('message-row-m-dec').findByType('Pressable' as any);
    expect(bubble().props['aria-busy']).toBe(false);
    fireEvent.press(bubble());
    expect(bubble().props['aria-busy']).toBe(true);
    await act(async () => { resolveRetry(); });
    expect(bubble().props['aria-busy']).toBe(false);

    // Open reply preview to render replyPreviewClose icon
    await longPress(screen.getByText(/Retry icon check/));
    await tap(screen.getByText('Reply'));

    for (const iconName of ['ellipsis-vertical', 'send', 'close']) {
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
  });

  it('hardens Profile rename modal with savingRef double-submit guard, error clear on edit, safe-area insets, header role, and busy states', async () => {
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

    // Two synchronous presses in the same tick must invoke onRename only once (savingRef guard)
    act(() => {
      fireEvent.press(saveBtn());
      fireEvent.press(saveBtn());
    });
    expect(onRename).toHaveBeenCalledTimes(1);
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
    expect(screen.getByText('Safety number')).toBeTruthy();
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
      const revokeLabelStyle = StyleSheet.flatten(screen.getByText('Revoke delivery').props.style);
      expect(revokeLabelStyle.color).not.toBe(colors.error);
      expect(revokeLabelStyle.color).not.toBe(colors.errorText);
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
      expect(screen.queryByText('Allow delivery')).toBeNull();
      expect(screen.queryByText('Revoke delivery')).toBeNull();
      expect(screen.queryByText('Request permission to send')).toBeNull();
      expect(screen.queryByText('Delivery allowed')).toBeNull();
      expect(screen.queryByText('Delivery not allowed')).toBeNull();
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
      expect(screen.getByText('Revoke delivery')).toBeTruthy();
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
    expect(screen.queryByText('Allow delivery')).toBeNull();
    expect(screen.queryByText('Revoke delivery')).toBeNull();
    expect(screen.queryByText('Request permission to send')).toBeNull();
    expect(screen.queryByText('Blocked')).toBeNull();
    expect(onReadGrant).not.toHaveBeenCalled();

    await tap(screen.getByRole('button', { name: 'Unblock Alice' }));
    await tap(screen.getByRole('button', { name: 'Unblock' }));
    expect(onUnblockContact).toHaveBeenCalledWith('peer-1');
    expect(screen.queryByText('Blocked — unblock to manage messaging permissions.')).toBeNull();
    expect(screen.getByText('Allow delivery')).toBeTruthy();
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
    expect(screen.getByText('Allow delivery')).toBeTruthy();
    await tap(screen.getByText('Allow delivery'));

    expect(onSetGrant).toHaveBeenCalledWith('peer-1', true);
    expect(onReadBlocked).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();
    expect(screen.queryByText('Delivery allowed')).toBeNull();
    expect(screen.queryByText('Revoke delivery')).toBeNull();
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
    expect(screen.getByText('Allow delivery')).toBeTruthy();

    // Start onSetGrant while initial block read is still in flight.
    act(() => { fireEvent.press(screen.getByText('Allow delivery')); });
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
