import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Platform, StyleSheet } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import ChatView from '../src/views/ChatView';
import ChatOverview, { type Chat } from '../src/views/ChatOverview';
import { ScreenPrivacy } from '../src/components/ScreenPrivacy';
import type { ChatMessage } from '../src/service/Messenger';
import { chatProps } from '../test/chatProps';

// This project runs Jest in Node: replace native host views, while rendering Modal children when visible.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    TextInput: 'TextInput',
    ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'View',
    ScrollView: 'View',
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
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/components', () => ({
  Icon: 'Icon',
  IdentityChangedNotice: () => null,
  SafetyNumber: () => null,
  ChatHeader: ({ onOpenProfile, onPressIdentity }: any) =>
    require('react').createElement(
      'View',
      {},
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

  it('opens message options via accessibilityActions on the text bubble Pressable', async () => {
    renderChat([textMsg({ id: 'm-a11y', text: 'Accessible text' })]);
    const bubble = screen.getByTestId('message-row-m-a11y').findByType('Pressable' as any);
    expect(bubble.props.accessibilityActions).toEqual([{ name: 'options', label: 'Message options' }]);

    await act(async () => {
      fireEvent(bubble, 'accessibilityAction', { nativeEvent: { actionName: 'options' } });
    });
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete locally')).toBeTruthy();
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
});
