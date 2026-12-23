import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, StyleSheet, Text } from 'react-native';
import ChatView from '../src/views/ChatView';
import SignupView from '../src/views/SignupView';
import { PhotoAction } from '../src/components/PhotoAction';
import { chatProps } from '../test/chatProps';

const keyboardListeners: Record<string, Set<() => void>> = {};
let lastFlatListProps: any = null;
const mockScrollToOffset = jest.fn();
const mockReduceMotionListeners = new Set<(enabled: boolean) => void>();
const mockIsReduceMotionEnabled = jest.fn<Promise<boolean>, []>(() => new Promise(() => {}));

// This project runs Jest in Node: replace native host views and capture keyboard listeners.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator',
    Alert: { alert: jest.fn() },
    KeyboardAvoidingView: 'KeyboardAvoidingView', Modal: () => null, TouchableOpacity: 'TouchableOpacity',
    Pressable: 'Pressable', ScrollView: 'ScrollView',
    FlatList: (props: any) => {
      React.useImperativeHandle(props.ref, () => ({ scrollToOffset: mockScrollToOffset }));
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
    AccessibilityInfo: {
      isReduceMotionEnabled: () => mockIsReduceMotionEnabled(),
      addEventListener: (event: string, listener: (enabled: boolean) => void) => {
        if (event === 'reduceMotionChanged') mockReduceMotionListeners.add(listener);
        return { remove: () => { mockReduceMotionListeners.delete(listener); } };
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
jest.mock('expo-camera', () => ({
  CameraView: 'Camera',
  Camera: {
    getCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  },
}));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48 }) }));
jest.mock('../src/components', () => ({
  Icon: 'Icon', IdentityChangedNotice: () => null, SafetyNumber: () => null, ChatHeader: () => null,
}));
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
  it('delays the chat loading indicator without replacing the messages area', () => {
    jest.useFakeTimers();
    try {
      render(<ChatView {...chatProps} loadingMessages />);
      expect(screen.getByTestId('chat-messages-area')).toBeTruthy();
      expect(screen.UNSAFE_queryByType('ActivityIndicator' as any)).toBeNull();
      act(() => jest.advanceTimersByTime(199));
      expect(screen.queryByRole('progressbar', { name: 'Loading' })).toBeNull();
      act(() => jest.advanceTimersByTime(1));
      expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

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
    expect(lastFlatListProps.maintainVisibleContentPosition).toBeUndefined();
    expect(lastFlatListProps.data.map((item: { id: string }) => item.id)).toEqual(['second', 'first']);
  });

  it('keeps the oldest message below the identity review as it expands and collapses', () => {
    render(<ChatView {...chatProps} trust={{ ...chatProps.trust, isRequired: true }} />);
    const original = lastFlatListProps.contentContainerStyle;
    const review = screen.getByText('Verify safety number');
    fireEvent(review, 'layout', { nativeEvent: { layout: { height: 211.5 } } });
    expect(lastFlatListProps.contentContainerStyle.paddingBottom).toBe(original.paddingBottom + 212);
    fireEvent(review, 'layout', { nativeEvent: { layout: { height: 64 } } });
    expect(lastFlatListProps.contentContainerStyle.paddingBottom).toBe(original.paddingBottom + 64);
    expect(lastFlatListProps.contentContainerStyle.paddingTop).toBe(original.paddingTop);
  });

  it('bounds reviewOverlay with a responsive usable-height cap and visible scrollbar so stacked banners stay readable above inputBar', () => {
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    const dims = jest.spyOn(native, 'useWindowDimensions');
    try {
      // Default 800dp viewport with insets { top: 24, bottom: 48 }:
      // header = 84, bottomClearance = (48 + 68) + 12 = 128, usable = 588 -> 70% = 412.
      render(
        <ChatView
          {...chatProps}
          connectionNotice={<Text>Offline · Retry</Text>}
          trust={{ ...chatProps.trust, isRequired: true, hasHeld: true }}
        />,
      );
      const overlay = screen.getByTestId('chat-review-overlay');
      const overlayStyle = Object.assign({}, ...[overlay.props.style].flat(Infinity).filter(Boolean));
      expect(overlayStyle.maxHeight).toBe(412);
      expect(overlayStyle.maxHeight).not.toBe('45%');
      const scrollView = overlay.findByType('ScrollView' as any);
      expect(scrollView.props.bounces).toBe(false);
      expect(scrollView.props.showsVerticalScrollIndicator).toBe(true);
      expect(screen.getByText('Offline · Retry')).toBeTruthy();
      expect(screen.getByText('Verify safety number')).toBeTruthy();
      expect(screen.getByText('Cancel held messages')).toBeTruthy();

      // Dynamic inputBar growth or chatBody shrinkage (e.g. keyboard open) tightens the cap so overlay never overlaps inputBar.
      const inputBar = screen.UNSAFE_getByType('BlurView' as any);
      act(() => {
        inputBar.props.onLayout({ nativeEvent: { layout: { height: 160 } } });
      });
      // usable = 800 - 84 - (160 + 12) = 544 -> 70% = 381.
      const resizedStyle = Object.assign({}, ...[screen.getByTestId('chat-review-overlay').props.style].flat(Infinity).filter(Boolean));
      expect(resizedStyle.maxHeight).toBe(381);

      const chatBody = avoidingView().props.children[0];
      act(() => {
        chatBody.props.onLayout({ nativeEvent: { layout: { height: 340 } } });
      });
      // usable = 340 - 84 - 172 = 84 -> capped at usable height (84) so it never collides with inputBar.
      const keyboardShrunkStyle = Object.assign({}, ...[screen.getByTestId('chat-review-overlay').props.style].flat(Infinity).filter(Boolean));
      expect(keyboardShrunkStyle.maxHeight).toBe(84);
    } finally {
      dims.mockRestore();
    }
  });

  it('clamps reviewOverlay maxHeight to at least 240 on shorter viewports when usable height allows it', () => {
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    const dims = jest.spyOn(native, 'useWindowDimensions');
    try {
      // height = 480, header = 84, bottomClearance = 128 -> usable = 268, 70% = 188 -> clamped to 240 (<= 268).
      dims.mockReturnValue({ width: 800, height: 480, scale: 2, fontScale: 1 });
      render(<ChatView {...chatProps} trust={{ ...chatProps.trust, isRequired: true, hasHeld: true }} />);
      const overlay = screen.getByTestId('chat-review-overlay');
      const overlayStyle = Object.assign({}, ...[overlay.props.style].flat(Infinity).filter(Boolean));
      expect(overlayStyle.maxHeight).toBe(240);
    } finally {
      dims.mockRestore();
    }
  });

  const older = { id: 'older', text: 'Older message', timestamp: 1000, isSent: false };
  const latest = { id: 'latest', text: 'Latest message', timestamp: 2000, isSent: false };
  const incoming = { id: 'incoming', text: 'Incoming message', timestamp: 3000, isSent: false };
  const scroll = (y: number) => act(() => lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y } } }));

  beforeEach(() => mockScrollToOffset.mockClear());

  it('follows incoming messages near the latest edge after layout without animation', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);
    scroll(12);
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming]} />);

    // The native list must not preserve an old row over the latest edge here.
    expect(lastFlatListProps.maintainVisibleContentPosition).toBeUndefined();
    mockScrollToOffset.mockClear();
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  });

  it('does not snap back when old rows resize near the latest edge after following an arrival', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 900));
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));

    scroll(12);
    mockScrollToOffset.mockClear();
    act(() => lastFlatListProps.onContentSizeChange?.(360, 1100));
    expect(mockScrollToOffset).not.toHaveBeenCalled();
  });

  it('jumps to a new outgoing text row, not to incoming rows while waiting for the send', () => {
    const onSend = jest.fn();
    const { rerender } = render(<ChatView {...chatProps} onSend={onSend} messages={[older, latest]} />);
    scroll(80);
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), '  My message  ');
    fireEvent.press(screen.getByLabelText('Send message'));
    expect(onSend).toHaveBeenCalledWith('My message');

    rerender(<ChatView {...chatProps} onSend={onSend} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-scroll-to-bottom')).toBeTruthy();

    const sent = { id: 'sent', text: 'My message', timestamp: 4000, isSent: true, pending: true };
    const nextIncoming = { ...incoming, id: 'next', timestamp: 5000 };
    rerender(<ChatView {...chatProps} onSend={onSend} messages={[older, latest, incoming, sent, nextIncoming]} />);
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
    expect(lastFlatListProps.maintainVisibleContentPosition).toBeUndefined();
    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();

    mockScrollToOffset.mockClear();
    act(() => lastFlatListProps.onContentSizeChange?.(360, 1000));
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });

    scroll(80);
    mockScrollToOffset.mockClear();
    rerender(<ChatView {...chatProps} onSend={onSend}
      messages={[older, latest, incoming, { ...sent, pending: false, failed: true }, nextIncoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 1000));
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-scroll-to-bottom')).toBeTruthy();
  });

  it('does not leave history when the photo picker closes without publishing a row', async () => {
    const onChoosePhoto = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('photo failed'));
    const { rerender } = render(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} messages={[older, latest]} />);
    scroll(80);
    for (let attempt = 0; attempt < 2; attempt++) {
      await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' })));
      expect(mockScrollToOffset).not.toHaveBeenCalled();
    }
    expect(onChoosePhoto).toHaveBeenCalledTimes(2);
    rerender(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expect(screen.getByTestId('chat-scroll-to-bottom')).toBeTruthy();
  });

  it('jumps when a chosen photo publishes an uploading row, without waiting for a receipt', async () => {
    const onChoosePhoto = jest.fn(() => new Promise<void>(() => {}));
    const { rerender } = render(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} messages={[older, latest]} />);
    scroll(80);
    fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    const photo = { id: 'photo', text: 'Photo', timestamp: 3000, isSent: true,
      photo: { state: 'uploading' as const, transfer: 'transfer' } };
    rerender(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} messages={[older, latest, photo]} />);
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  });

  it('preserves older rows on arrival and offers an accessible jump back to latest', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);
    // Even a modest scroll back should leave the jump reachable.
    scroll(80);
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));

    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expect(lastFlatListProps.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    fireEvent.press(screen.getByRole('button', { name: 'Scroll to latest messages' }));
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });

    scroll(0);
    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();
    mockScrollToOffset.mockClear();
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, { ...incoming, id: 'next' }]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 1000));
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  });

  it('follows a new latest message in an unchanged-size snapshot but not a status-only update', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);
    rerender(<ChatView {...chatProps} messages={[older, { ...latest, pending: true }]} />);
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    rerender(<ChatView {...chatProps} messages={[latest, incoming]} />);
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  });

  it('shows the scroll-to-bottom button only when scrolled up past the threshold', () => {
    lastFlatListProps = null;
    render(<ChatView {...chatProps} />);

    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();

    act(() => {
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: 260 } } });
    });
    const scrollToBottom = screen.getByTestId('chat-scroll-to-bottom');
    expect(scrollToBottom).toBeTruthy();
    const flat = StyleSheet.flatten(scrollToBottom.props.style);
    const slop = scrollToBottom.props.hitSlop;
    const slopObj = typeof slop === 'number'
      ? { top: slop, bottom: slop, left: slop, right: slop }
      : (slop ?? { top: 0, bottom: 0, left: 0, right: 0 });
    expect((flat.width ?? 0) + (slopObj.left ?? 0) + (slopObj.right ?? 0)).toBeGreaterThanOrEqual(44);
    expect((flat.height ?? 0) + (slopObj.top ?? 0) + (slopObj.bottom ?? 0)).toBeGreaterThanOrEqual(44);
    const chevron = scrollToBottom.findByType('Icon' as any);
    expect(chevron.props.accessible).toBe(false);
    expect(chevron.props.accessibilityElementsHidden).toBe(true);
    expect(chevron.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(chevron.props['aria-hidden']).toBe(true);

    act(() => {
      lastFlatListProps.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
    });
    expect(screen.queryByTestId('chat-scroll-to-bottom')).toBeNull();
  });

  it('does not auto-follow incoming arrivals during an active drag near offset 24, while idle at 24 still follows', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);

    act(() => lastFlatListProps.onScrollBeginDrag?.());
    scroll(24);
    mockScrollToOffset.mockClear();

    rerender(<ChatView {...chatProps} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Ending the drag does not retroactively snap back from the suppressed arrival.
    act(() => lastFlatListProps.onScrollEndDrag?.());
    act(() => lastFlatListProps.onContentSizeChange?.(360, 960));
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // While idle at offset 24, the next incoming arrival follows as expected.
    const nextIncoming = { id: 'incoming-2', text: 'Idle arrival', timestamp: 4000, isSent: false };
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, nextIncoming]} />);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    mockScrollToOffset.mockClear();
    act(() => lastFlatListProps.onContentSizeChange?.(360, 1020));
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });

    // Momentum end also clears drag suppression.
    act(() => lastFlatListProps.onScrollBeginDrag?.());
    scroll(24);
    mockScrollToOffset.mockClear();
    const thirdIncoming = { id: 'incoming-3', text: 'During momentum', timestamp: 5000, isSent: false };
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, nextIncoming, thirdIncoming]} />);
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    act(() => lastFlatListProps.onMomentumScrollEnd?.());
    const fourthIncoming = { id: 'incoming-4', text: 'After momentum', timestamp: 6000, isSent: false };
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, nextIncoming, thirdIncoming, fourthIncoming]} />);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });

  it('does not auto-follow incoming arrivals during momentum scroll after drag ends, and resumes once momentum ends', () => {
    const { rerender } = render(<ChatView {...chatProps} messages={[older, latest]} />);

    // Real flick sequence: beginDrag -> endDrag -> momentumBegin while still near offset 24.
    act(() => lastFlatListProps.onScrollBeginDrag?.());
    scroll(24);
    act(() => lastFlatListProps.onScrollEndDrag?.());
    act(() => lastFlatListProps.onMomentumScrollBegin?.());
    mockScrollToOffset.mockClear();

    rerender(<ChatView {...chatProps} messages={[older, latest, incoming]} />);
    act(() => lastFlatListProps.onContentSizeChange?.(360, 950));
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Ending momentum does not retroactively snap back for the suppressed arrival.
    act(() => lastFlatListProps.onMomentumScrollEnd?.());
    act(() => lastFlatListProps.onContentSizeChange?.(360, 960));
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Once idle at offset 24, the next incoming arrival auto-follows.
    const nextIncoming = { id: 'incoming-momentum-done', text: 'Idle again', timestamp: 4000, isSent: false };
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, nextIncoming]} />);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });

    // Catching a momentum scroll with a new drag and releasing without velocity clears momentum suppression.
    act(() => lastFlatListProps.onMomentumScrollBegin?.());
    act(() => lastFlatListProps.onScrollBeginDrag?.());
    scroll(16);
    act(() => lastFlatListProps.onScrollEndDrag?.());
    mockScrollToOffset.mockClear();

    const afterCatch = { id: 'incoming-after-catch', text: 'After catch', timestamp: 5000, isSent: false };
    rerender(<ChatView {...chatProps} messages={[older, latest, incoming, nextIncoming, afterCatch]} />);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });
});

describe('PhotoAction disconnect lifecycle and single-picker lock', () => {
  beforeEach(() => {
    jest.mocked(Alert.alert).mockClear();
    mockIsReduceMotionEnabled.mockImplementation(() => new Promise(() => {}));
  });

  afterEach(() => {
    act(() => {
      mockReduceMotionListeners.forEach((listener) => listener(false));
    });
  });

  it('disables presses and renders muted opacity when PhotoAction is disabled', async () => {
    const onPress = jest.fn(async () => {});
    render(
      <PhotoAction label="Choose a photo" busyColor="#fff" disabled onPress={onPress} onError={() => 'err'}>
        <Text>img</Text>
      </PhotoAction>,
    );

    const button = screen.getByRole('button', { name: 'Choose a photo' });
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ busy: false, disabled: true });
    expect(StyleSheet.flatten(button.props.style).opacity).toBeLessThan(1);

    await act(async () => {
      fireEvent.press(button);
    });
    expect(onPress).not.toHaveBeenCalled();
  });

  it('keeps PhotoAction mounted when connection drops mid-pick so errors still alert', async () => {
    let rejectPick!: (err: Error) => void;
    const onChoosePhoto = jest.fn(() => new Promise<void>((_resolve, reject) => { rejectPick = reject; }));
    const { rerender } = render(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} />);

    fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);

    // Chat drops offline while the picker promise is still unresolved.
    rerender(<ChatView {...chatProps} connectionNotice={<Text>Offline · Retry</Text>} onChoosePhoto={onChoosePhoto} />);
    const offlineButton = screen.getByRole('button', { name: 'Choose a photo' });
    expect(offlineButton.props.disabled).toBe(true);
    expect(offlineButton.props.accessibilityState).toEqual({ busy: true, disabled: true });

    await act(async () => {
      rejectPick(new Error('relay offline'));
    });

    expect(Alert.alert).toHaveBeenCalledWith(
      'Photo',
      'Could not send this photo. Try again or choose another still image.',
    );
  });

  it('preserves the single-picker lock across an offline-then-online transition while the first pick is pending', async () => {
    let resolvePick!: () => void;
    const onChoosePhoto = jest.fn(() => new Promise<void>((resolve) => { resolvePick = resolve; }));
    const { rerender } = render(<ChatView {...chatProps} onChoosePhoto={onChoosePhoto} />);

    fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);

    rerender(<ChatView {...chatProps} connectionNotice={<Text>Offline · Retry</Text>} onChoosePhoto={onChoosePhoto} />);
    rerender(<ChatView {...chatProps} connectionNotice={undefined} onChoosePhoto={onChoosePhoto} />);

    const button = screen.getByRole('button', { name: 'Choose a photo' });
    expect(button.props.disabled).toBe(true);
    expect(button.props.accessibilityState).toEqual({ busy: true, disabled: true });

    await act(async () => {
      fireEvent.press(button);
    });
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePick();
    });
    expect(screen.getByRole('button', { name: 'Choose a photo' }).props.disabled).toBe(false);
  });

  it('disables PhotoAction while loadingMessages is true or loadError is set', async () => {
    const onChoosePhoto = jest.fn(async () => {});
    const { rerender } = render(<ChatView {...chatProps} loadingMessages onChoosePhoto={onChoosePhoto} />);

    const loadingButton = screen.getByRole('button', { name: 'Choose a photo' });
    expect(loadingButton.props.disabled).toBe(true);
    expect(loadingButton.props.accessibilityState).toEqual({ busy: false, disabled: true });
    await act(async () => {
      fireEvent.press(loadingButton);
    });
    expect(onChoosePhoto).not.toHaveBeenCalled();

    rerender(
      <ChatView
        {...chatProps}
        loadingMessages={false}
        loadError="Could not load chat history."
        onChoosePhoto={onChoosePhoto}
      />,
    );
    const errorButton = screen.getByRole('button', { name: 'Choose a photo' });
    expect(errorButton.props.disabled).toBe(true);
    expect(errorButton.props.accessibilityState).toEqual({ busy: false, disabled: true });
    await act(async () => {
      fireEvent.press(errorButton);
    });
    expect(onChoosePhoto).not.toHaveBeenCalled();

    rerender(<ChatView {...chatProps} loadingMessages={false} loadError={undefined} onChoosePhoto={onChoosePhoto} />);
    expect(screen.getByRole('button', { name: 'Choose a photo' }).props.disabled).toBe(false);
  });

  it('exposes aria-busy and hides the decorative spinner from screen readers while busy', async () => {
    let resolvePick!: () => void;
    const onPress = jest.fn(() => new Promise<void>((resolve) => { resolvePick = resolve; }));
    render(
      <PhotoAction label="Choose a photo" busyColor="#fff" onPress={onPress} onError={() => 'err'}>
        <Text>img</Text>
      </PhotoAction>,
    );

    const button = () => screen.getByRole('button', { name: 'Choose a photo' });
    expect(button().props['aria-busy']).toBe(false);

    fireEvent.press(button());
    expect(button().props['aria-busy']).toBe(true);
    const spinner = screen.UNSAFE_getByType('ActivityIndicator' as any);
    expect(spinner.props['aria-hidden']).toBe(true);
    expect(spinner.props.accessible).toBe(false);
    expect(spinner.props.accessibilityElementsHidden).toBe(true);
    expect(spinner.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(spinner.parent?.props['aria-hidden']).toBe(true);

    await act(async () => { resolvePick(); });
    expect(button().props['aria-busy']).toBe(false);
  });

  it('renders a static aria-hidden fallback icon instead of ActivityIndicator when reduced motion is enabled', async () => {
    mockIsReduceMotionEnabled.mockResolvedValue(true);
    let resolvePick!: () => void;
    const onPress = jest.fn(() => new Promise<void>((resolve) => { resolvePick = resolve; }));
    render(
      <PhotoAction label="Choose a photo" busyColor="#abc" onPress={onPress} onError={() => 'err'}>
        <Text>img</Text>
      </PhotoAction>,
    );
    await act(async () => { await Promise.resolve(); });

    fireEvent.press(screen.getByRole('button', { name: 'Choose a photo' }));
    expect(screen.UNSAFE_queryByType('ActivityIndicator' as any)).toBeNull();
    const fallbackIcon = screen.UNSAFE_getByProps({ name: 'time-outline' });
    expect(fallbackIcon.props.color).toBe('#abc');
    expect(fallbackIcon.props['aria-hidden']).toBe(true);
    expect(fallbackIcon.props.accessible).toBe(false);
    expect(fallbackIcon.props.accessibilityElementsHidden).toBe(true);
    expect(fallbackIcon.props.importantForAccessibility).toBe('no-hide-descendants');

    await act(async () => { resolvePick(); });
  });

  it('disables PhotoAction while heldDraft or trust.isRequired is active', async () => {
    const onChoosePhoto = jest.fn(async () => {});
    const held = { id: 'h1', text: 'Held text', isSent: true, timestamp: 1000, held: true };

    const { rerender } = render(
      <ChatView {...chatProps} messages={[held]} onChoosePhoto={onChoosePhoto} />,
    );
    const heldBtn = screen.getByRole('button', { name: 'Choose a photo' });
    expect(heldBtn.props.disabled).toBe(true);
    await act(async () => { fireEvent.press(heldBtn); });
    expect(onChoosePhoto).not.toHaveBeenCalled();

    rerender(
      <ChatView
        {...chatProps}
        messages={[]}
        trust={{ ...chatProps.trust, isRequired: true }}
        onChoosePhoto={onChoosePhoto}
      />,
    );
    const trustBtn = screen.getByRole('button', { name: 'Choose a photo' });
    expect(trustBtn.props.disabled).toBe(true);
    await act(async () => { fireEvent.press(trustBtn); });
    expect(onChoosePhoto).not.toHaveBeenCalled();
  });
});
