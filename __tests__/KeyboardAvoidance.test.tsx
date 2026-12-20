import { act, render, screen } from '@testing-library/react-native';
import ChatView from '../src/views/ChatView';
import SignupView from '../src/views/SignupView';

const keyboardListeners: Record<string, Set<() => void>> = {};

// This project runs Jest in Node: replace native host views and capture keyboard listeners.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: () => null, TouchableOpacity: 'TouchableOpacity',
    Pressable: 'Pressable', ScrollView: 'ScrollView',
    FlatList: ({ data, renderItem }: any) => React.createElement('View', {}, data.map((item: any) =>
      React.createElement(React.Fragment, { key: item.id }, renderItem({ item })))),
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s }, Platform: { OS: 'android' },
    Keyboard: {
      addListener: (event: string, listener: () => void) => {
        (keyboardListeners[event] ??= new Set()).add(listener);
        return { remove: () => keyboardListeners[event].delete(listener) };
      },
    },
    useColorScheme: () => 'dark',
  };
});
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48 }) }));
jest.mock('../src/components', () => ({
  Icon: 'Icon', IdentityChangedNotice: () => null, SafetyNumber: () => null, ChatHeader: () => null,
}));
jest.mock('../src/components/PhotoAction', () => ({ PhotoAction: () => null }));
jest.mock('../src/components/PhotoBubble', () => ({ PhotoBubble: () => null }));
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
