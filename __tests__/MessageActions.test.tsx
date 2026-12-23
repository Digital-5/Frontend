import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';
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
    Modal: ({ visible, children }: any) => (visible ? children : null),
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
      flatten: (s: unknown) => s,
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Platform: { OS: 'android', select: (options: { android: string }) => options.android },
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

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => {}) }));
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
  ChatHeader: () => null,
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
});

describe('ChatOverview chat management', () => {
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
