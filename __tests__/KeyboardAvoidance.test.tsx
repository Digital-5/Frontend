import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ChatView from '../src/views/ChatView';
import SignupView from '../src/views/SignupView';
import { chatProps } from '../test/chatProps';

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
    Platform: { OS: 'android', select: (options: { android: string }) => options.android },
    Keyboard: {
      addListener: (event: string, listener: () => void) => {
        (keyboardListeners[event] ??= new Set()).add(listener);
        return { remove: () => keyboardListeners[event].delete(listener) };
      },
    },
    useColorScheme: () => 'dark',
    useWindowDimensions: () => ({ width: 360, height: 800, fontScale: 1 }),
    Animated: {
      View: 'View',
      Value: class { setValue() {} interpolate() { return 0; } stopAnimation() {} },
      spring: () => ({ start: () => {}, stop: () => {} }),
    },
    PanResponder: { create: () => ({ panHandlers: {} }) },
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
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'fixture' }));
jest.mock('../assets/profile.jpeg', () => 1);
jest.mock('../assets/D5_icon.png', () => 1);

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const emit = (event: string) => act(() => keyboardListeners[event]?.forEach((listener) => listener()));
const avoidingView = () => screen.UNSAFE_getByType('KeyboardAvoidingView' as any);

const views = {
  ChatView: () => <ChatView {...chatProps} />,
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
  it('uses minHeight without a fixed height on the input bar BlurView', () => {
    render(<ChatView {...chatProps} />);
    const inputBar = screen.UNSAFE_getByType('BlurView' as any);
    const flatStyle = Object.assign({}, ...[inputBar.props.style].flat().filter(Boolean));
    expect(flatStyle.minHeight).toBe(48 + 68);
    expect(flatStyle).not.toHaveProperty('height');
  });

  it('updates FlatList contentContainerStyle paddingTop when the input bar resizes via onLayout without clipping messagesArea', () => {
    lastFlatListProps = null;
    render(<ChatView {...chatProps} />);
    const inputBar = screen.UNSAFE_getByType('BlurView' as any);
    const messagesArea = screen.getByTestId('chat-messages-area');
    const chatBody = avoidingView().props.children[0];
    const chatBodyStyle = Object.assign({}, ...[chatBody.props.style].flat().filter(Boolean));
    expect(chatBodyStyle.flex).toBe(1);
    const messagesAreaStyle = Object.assign({}, ...[messagesArea.props.style].flat().filter(Boolean));
    expect(messagesAreaStyle).not.toHaveProperty('paddingTop');
    expect(messagesAreaStyle).not.toHaveProperty('paddingBottom');

    expect(lastFlatListProps.contentContainerStyle.paddingTop).toBe((48 + 68) + 12);

    act(() => {
      inputBar.props.onLayout({ nativeEvent: { layout: { height: 140 } } });
    });
    expect(lastFlatListProps.contentContainerStyle.paddingTop).toBe(140 + 12);

    act(() => {
      inputBar.props.onLayout({ nativeEvent: { layout: { height: 76 } } });
    });
    expect(lastFlatListProps.contentContainerStyle.paddingTop).toBe(76 + 12);
  });

  it('renders an inverted FlatList with smooth scroll physics and newest-first reversed messages', () => {
    lastFlatListProps = null;
    const messages = [
      { id: 'first', text: 'First message', timestamp: 1000, isSent: false },
      { id: 'second', text: 'Second message', timestamp: 2000, isSent: true },
    ];
    render(<ChatView {...chatProps} messages={messages} />);

    expect(lastFlatListProps).not.toBeNull();
    expect(lastFlatListProps.inverted).toBe(true);
    expect(lastFlatListProps.alwaysBounceVertical).toBe(true);
    expect(lastFlatListProps.bounces).toBe(true);
    expect(lastFlatListProps.overScrollMode).toBe('always');
    expect(lastFlatListProps.keyboardShouldPersistTaps).toBe('handled');
    expect(lastFlatListProps.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    expect(lastFlatListProps.data.map((item: { id: string }) => item.id)).toEqual(['second', 'first']);
  });

  it('keeps the oldest message below the identity review as it expands and collapses', () => {
    render(<ChatView {...chatProps} />);
    const original = lastFlatListProps.contentContainerStyle;
    const review = screen.getByText('Compare security codes');
    fireEvent(review, 'layout', { nativeEvent: { layout: { height: 211.5 } } });
    expect(lastFlatListProps.contentContainerStyle.paddingBottom).toBe(original.paddingBottom + 212);
    fireEvent(review, 'layout', { nativeEvent: { layout: { height: 64 } } });
    expect(lastFlatListProps.contentContainerStyle.paddingBottom).toBe(original.paddingBottom + 64);
    expect(lastFlatListProps.contentContainerStyle.paddingTop).toBe(original.paddingTop);
  });

  it('shows the scroll-to-bottom button only when scrolled up past the threshold', () => {
    lastFlatListProps = null;
    render(<ChatView {...chatProps} />);

    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();

    act(() => {
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: 260 } } });
    });
    expect(screen.getByTestId('chat-scroll-to-bottom')).toBeTruthy();

    act(() => {
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
    });
    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();
  });
});
