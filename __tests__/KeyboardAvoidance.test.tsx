import { act, render, screen } from '@testing-library/react-native';
import ChatView from '../src/views/ChatView';
import SignupView from '../src/views/SignupView';

const keyboardListeners: Record<string, Set<() => void>> = {};
let lastFlatListProps: any = null;

// This project runs Jest in Node: replace native host views and capture keyboard listeners.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: () => null, TouchableOpacity: 'TouchableOpacity',
    Pressable: 'Pressable', ScrollView: 'ScrollView',
    FlatList: (props: any) => {
      lastFlatListProps = props;
      return React.createElement('View', {}, props.data.map((item: any) =>
        React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item }))));
    },
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) => (Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean)) : s),
    },
    Platform: { OS: 'android' },
    Keyboard: {
      addListener: (event: string, listener: () => void) => {
        (keyboardListeners[event] ??= new Set()).add(listener);
        return { remove: () => keyboardListeners[event].delete(listener) };
      },
    },
    useColorScheme: () => 'dark',
  };
});
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48 }) }));
jest.mock('../src/components', () => ({
  Icon: 'Icon', IdentityChangedNotice: () => null, SafetyNumber: () => null, ChatHeader: () => null,
}));
jest.mock('../src/components/PhotoAction', () => ({ PhotoAction: () => null }));
jest.mock('../src/components/PhotoBubble', () => ({ PhotoBubble: () => null }));
jest.mock('../src/components/PhotoViewerModal', () => ({ PhotoViewerModal: () => null }));
jest.mock('../src/components/MessageMeta', () => ({ MessageMeta: () => null }));
jest.mock('../src/views/photoPicker', () => ({ PhotoAccessError: class extends Error {} }));
jest.mock('../assets/profile.jpeg', () => 1);
jest.mock('../assets/D5_icon.png', () => 1);

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const emit = (event: string) => act(() => keyboardListeners[event]?.forEach((listener) => listener()));
const avoidingView = () => screen.UNSAFE_getByType('KeyboardAvoidingView' as any);

const views = {
  ChatView: () => (
    <ChatView
      onBack={() => {}} messages={[]} loadingMessages={false} onSend={() => {}} peer="peer"
      onChoosePhoto={async () => {}} onLoadPhoto={async () => null} onRetry={async () => {}} onRename={async () => {}}
    />
  ),
  SignupView: () => <SignupView />,
};

describe.each(Object.entries(views))('%s on Android', (_name, View) => {
  it('avoids the keyboard only while it is shown', async () => {
    render(<View />);
    expect(avoidingView().props.enabled).toBe(false);

    await emit('keyboardDidShow');
    expect(avoidingView().props.enabled).toBe(true);

    await emit('keyboardDidHide');
    expect(avoidingView().props.enabled).toBe(false);
  });
});

describe('ChatView input bar sizing and scroll behavior', () => {
  const baseProps = {
    onBack: () => {},
    messages: [],
    loadingMessages: false,
    onSend: () => {},
    peer: 'peer',
    onChoosePhoto: async () => {},
    onLoadPhoto: async () => null,
    onRetry: async () => {},
    onRename: async () => {},
  };

  it('uses minHeight without a fixed height on the input bar BlurView', () => {
    render(<ChatView {...baseProps} />);
    const inputBar = screen.UNSAFE_getByType('BlurView' as any);
    const flatStyle = Object.assign({}, ...[inputBar.props.style].flat().filter(Boolean));
    expect(flatStyle.minHeight).toBe(48 + 68);
    expect(flatStyle).not.toHaveProperty('height');
  });

  it('updates messagesArea paddingBottom when the input bar resizes via onLayout', () => {
    render(<ChatView {...baseProps} />);
    const inputBar = screen.UNSAFE_getByType('BlurView' as any);
    const messagesArea = () => avoidingView().props.children[0];
    const getPaddingBottom = () => Object.assign({}, ...[messagesArea().props.style].flat().filter(Boolean)).paddingBottom;

    expect(getPaddingBottom()).toBe(48 + 68);

    act(() => {
      inputBar.props.onLayout({ nativeEvent: { layout: { height: 140 } } });
    });
    expect(getPaddingBottom()).toBe(140);

    act(() => {
      inputBar.props.onLayout({ nativeEvent: { layout: { height: 76 } } });
    });
    expect(getPaddingBottom()).toBe(76);
  });

  it('renders an inverted FlatList with newest-first reversed messages', () => {
    lastFlatListProps = null;
    const messages = [
      { id: 'first', text: 'First message', timestamp: 1000, isSent: false },
      { id: 'second', text: 'Second message', timestamp: 2000, isSent: true },
    ];
    render(<ChatView {...baseProps} messages={messages} />);

    expect(lastFlatListProps).not.toBeNull();
    expect(lastFlatListProps.inverted).toBe(true);
    expect(lastFlatListProps.data.map((item: { id: string }) => item.id)).toEqual(['second', 'first']);
  });
});
