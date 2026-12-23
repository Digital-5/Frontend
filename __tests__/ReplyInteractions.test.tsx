import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, Text } from 'react-native';
import ChatView, {
  COPY_FEEDBACK_DURATION_MS,
  FALLBACK_ITEM_HEIGHT,
  JUMP_HIGHLIGHT_DURATION_MS,
  SCROLL_RETRY_DELAY_MS,
} from '../src/views/ChatView';
import { formatMessageTime } from '../src/views/messageMeta';
import {
  IOS_BACK_GESTURE_EDGE,
  SWIPE_REPLY_MAX_DRAG,
  SWIPE_REPLY_THRESHOLD,
  SwipeToReplyRow,
  computeSwipeOffset,
  shouldStartSwipeReply,
} from '../src/components/SwipeToReplyRow';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import type { ChatMessage } from '../src/service/Messenger';
import { chatProps } from '../test/chatProps';

const mockScrollToIndex = jest.fn();
const mockScrollToOffset = jest.fn();
const mockSpring = jest.fn((..._args: unknown[]) => ({ start: jest.fn(), stop: jest.fn() }));
const mockReduceMotionListeners = new Set<(enabled: boolean) => void>();
const mockIsReduceMotionEnabled = jest.fn<Promise<boolean>, []>(() => new Promise(() => {}));
let lastFlatListProps: any = null;

jest.mock('react-native', () => {
  const React = require('react');
  class MockAnimatedValue {
    value: number;
    setValue = jest.fn((next: number) => {
      this.value = next;
    });
    stopAnimation = jest.fn();
    constructor(initial: number) {
      this.value = initial;
    }
    interpolate() {
      return this.value;
    }
  }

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
    FlatList: React.forwardRef((props: any, ref: any) => {
      lastFlatListProps = props;
      React.useImperativeHandle(ref, () => ({
        scrollToIndex: mockScrollToIndex,
        scrollToOffset: mockScrollToOffset,
      }));
      return React.createElement(
        'View',
        {},
        props.data.map((item: any) =>
          React.createElement(React.Fragment, { key: item.id }, props.renderItem({ item })),
        ),
      );
    }),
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
      OS: 'ios',
      select: (options: Record<string, unknown>) => options.ios ?? options.default,
    },
    Keyboard: { addListener: () => ({ remove() {} }) },
    Alert: { alert: jest.fn() },
    AccessibilityInfo: {
      isReduceMotionEnabled: () => mockIsReduceMotionEnabled(),
      addEventListener: (event: string, listener: (enabled: boolean) => void) => {
        if (event === 'reduceMotionChanged') mockReduceMotionListeners.add(listener);
        return { remove: () => { mockReduceMotionListeners.delete(listener); } };
      },
    },
    useColorScheme: () => 'dark',
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    Animated: {
      View: 'AnimatedView',
      Value: MockAnimatedValue,
      spring: (...args: any[]) => mockSpring(...args),
    },
    PanResponder: {
      create: (config: Record<string, unknown>) => ({
        panHandlers: { __panConfig: config },
      }),
    },
  };
});

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => {}) }));
jest.mock('expo-camera', () => ({
  CameraView: 'Camera',
  Camera: {
    getCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  },
}));
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/components', () => ({
  Icon: 'Icon',
  IdentityChangedNotice: ({ name }: any) => require('react').createElement('Text', {}, `${name} moved`),
  SafetyNumber: () => null,
  ChatHeader: () => null,
}));
jest.mock('../src/components/PhotoAction', () => ({ PhotoAction: () => null }));
jest.mock('../src/views/photoPicker', () => ({ PhotoAccessError: class extends Error {} }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'fixture' }));
jest.mock('../src/service/photoActions', () => ({ savePhotoToLibrary: jest.fn(), sharePhoto: jest.fn() }));
jest.mock('../assets/profile.jpeg', () => 1);

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const textMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  text: 'Hello there',
  isSent: false,
  timestamp: new Date(2026, 0, 1, 12, 0).getTime(),
  ...overrides,
});

const photoMsg = (overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'p1',
  text: 'private descriptor',
  isSent: true,
  timestamp: new Date(2026, 0, 1, 12, 5).getTime(),
  photo: { state: 'delivered', transfer: 't1' },
  ...overrides,
});

function buildChatElement(
  messages: ChatMessage[],
  overrides: Partial<Parameters<typeof ChatView>[0]> = {},
  mode: ThemeMode = 'dark',
) {
  const onSend = overrides.onSend ?? jest.fn();
  const onRetry = overrides.onRetry ?? jest.fn(async () => {});
  const onLoadPhoto = overrides.onLoadPhoto ?? jest.fn(async () => null);
  return {
    onSend,
    onRetry,
    onLoadPhoto,
    element: (
      <ThemeContext.Provider value={mode}>
        <ChatView
          {...chatProps}
          chatPartnerName="Alice"
          messages={messages}
          loadingMessages={false}
          onBack={() => {}}
          onSend={onSend}
          peer="peer-1"
          onChoosePhoto={async () => {}}
          onLoadPhoto={onLoadPhoto}
          onRetry={onRetry}
          onDeleteMessage={async () => {}}
          onRename={async () => {}}
          {...overrides}
        />
      </ThemeContext.Provider>
    ),
  };
}

function renderChat(
  messages: ChatMessage[],
  overrides: Partial<Parameters<typeof ChatView>[0]> = {},
  mode: ThemeMode = 'dark',
) {
  const { element, onSend, onRetry, onLoadPhoto } = buildChatElement(messages, overrides, mode);
  const result = render(element);
  return { ...result, onSend, onRetry, onLoadPhoto };
}

function getPanConfigForRow(messageId: string) {
  const row = screen.getByTestId(`message-row-${messageId}`);
  const animatedViews = row.findAllByType('AnimatedView' as any);
  const swipeTarget = animatedViews.find((node: any) => node.props.__panConfig);
  if (!swipeTarget) throw new Error(`No pan config found for message-row-${messageId}`);
  return swipeTarget.props.__panConfig;
}

function getIndicatorForRow(messageId: string) {
  const row = screen.getByTestId(`message-row-${messageId}`);
  const animatedViews = row.findAllByType('AnimatedView' as any);
  const indicator = animatedViews.find((node: any) => !node.props.__panConfig);
  if (!indicator) throw new Error(`No indicator found for message-row-${messageId}`);
  return indicator;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockIsReduceMotionEnabled.mockImplementation(() => new Promise(() => {}));
  lastFlatListProps = null;
  Platform.OS = 'ios';
});

afterEach(() => {
  act(() => {
    mockReduceMotionListeners.forEach((listener) => listener(false));
  });
  jest.useRealTimers();
});

describe('SwipeToReplyRow pure gesture helpers', () => {
  it('claims clear right swipes outside the iOS left-edge zone', () => {
    expect(shouldStartSwipeReply(20, 0, 80)).toBe(true);
    expect(shouldStartSwipeReply(24, -6, IOS_BACK_GESTURE_EDGE)).toBe(true);
    expect(shouldStartSwipeReply(18, 5)).toBe(true);
  });

  it('rejects vertical scrolls, iOS left-edge swipes, left swipes, and small tap jitter', () => {
    // Vertical / diagonal scroll
    expect(shouldStartSwipeReply(15, 25, 100)).toBe(false);
    expect(shouldStartSwipeReply(30, 20, 100)).toBe(false);
    expect(shouldStartSwipeReply(20, 15, 100)).toBe(false);
    // iOS edge back-swipe zone
    expect(shouldStartSwipeReply(40, 0, 0)).toBe(false);
    expect(shouldStartSwipeReply(40, 0, 16)).toBe(false);
    expect(shouldStartSwipeReply(40, 0, IOS_BACK_GESTURE_EDGE - 1)).toBe(false);
    // Left swipe
    expect(shouldStartSwipeReply(-30, 0, 120)).toBe(false);
    // Tap jitter
    expect(shouldStartSwipeReply(5, 2, 100)).toBe(false);
    expect(shouldStartSwipeReply(12, 0, 100)).toBe(false);
  });

  it('tracks 1:1 up to threshold and applies bounded rubber-band damping past threshold', () => {
    expect(computeSwipeOffset(-20)).toBe(0);
    expect(computeSwipeOffset(0)).toBe(0);
    expect(computeSwipeOffset(28)).toBe(28);
    expect(computeSwipeOffset(SWIPE_REPLY_THRESHOLD)).toBe(SWIPE_REPLY_THRESHOLD);

    const damped = computeSwipeOffset(SWIPE_REPLY_THRESHOLD + 40);
    expect(damped).toBeGreaterThan(SWIPE_REPLY_THRESHOLD);
    expect(damped).toBeLessThan(SWIPE_REPLY_THRESHOLD + 40);
    expect(damped).toBeLessThan(SWIPE_REPLY_MAX_DRAG);

    const extreme = computeSwipeOffset(500);
    expect(extreme).toBeLessThanOrEqual(SWIPE_REPLY_MAX_DRAG);
  });
});

describe('ChatView tap quote to jump to original message', () => {
  it('jumps to an existing text message using its inverted index, highlights it, and clears highlight after timer', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'm1', text: 'Original text', isSent: false, timestamp: 1000 }),
      textMsg({ id: 'm2', text: 'Middle one', isSent: true, timestamp: 2000 }),
      textMsg({ id: 'm3', text: 'Middle two', isSent: false, timestamp: 3000 }),
      textMsg({
        id: 'm4',
        text: 'Replying back',
        isSent: true,
        timestamp: 4000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Original text' },
      }),
    ];
    renderChat(messages);

    const quote = screen.getByLabelText('Reply to Alice: Original text. Jump to original message');
    expect(quote.props.accessible).toBe(true);
    expect(quote.props.accessibilityRole).toBe('button');

    // Quote button must NOT be nested inside another Pressable or button (invalid HTML on RN Web).
    let ancestor = quote.parent;
    while (ancestor) {
      expect(ancestor.type).not.toBe('Pressable');
      expect(ancestor.props?.accessibilityRole).not.toBe('button');
      ancestor = ancestor.parent;
    }

    // Sibling body Pressable remains accessible with full status label and options action.
    const replyBody = screen.getByTestId('message-body-m4');
    expect(replyBody.props.accessible).toBe(true);
    expect(replyBody.props.accessibilityLabel).toBe(
      `Reply to Alice: Original text, Replying back, ${formatMessageTime(4000)}, Sent to server`,
    );
    expect(replyBody.props.accessibilityRole).toBeUndefined();
    expect(replyBody.props.accessibilityActions).toEqual([
      { name: 'options', label: 'Message options' },
      { name: 'reply', label: 'Reply' },
    ]);

    const plainBubble = screen.getByTestId('message-body-m1');
    expect(plainBubble.props.accessible).toBe(true);

    act(() => {
      fireEvent.press(quote);
    });

    // Inverted order is [m4, m3, m2, m1] -> m1 is at index 3.
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      index: 3,
      animated: true,
      viewPosition: 0.5,
    });

    const targetStyle = StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style);
    const otherStyle = StyleSheet.flatten(screen.getByTestId('message-row-m2').props.style);
    expect(targetStyle.backgroundColor).toBe(palettes.dark.messageHighlight);
    expect(targetStyle.borderColor).toBe(palettes.dark.messageHighlightBorder);
    expect(otherStyle.backgroundColor).toBeUndefined();

    act(() => {
      jest.advanceTimersByTime(JUMP_HIGHLIGHT_DURATION_MS);
    });

    const clearedStyle = StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style);
    expect(clearedStyle.backgroundColor).toBeUndefined();
    expect(clearedStyle.borderColor).toBe('transparent');
  });

  it('jumps to and highlights an existing photo message', async () => {
    jest.useFakeTimers();
    const messages = [
      photoMsg({ id: 'p1', timestamp: 1000 }),
      textMsg({
        id: 'm2',
        text: 'Great photo!',
        isSent: false,
        timestamp: 2000,
        replyTo: { id: 'p1', author: 'You', snippet: 'Photo' },
      }),
    ];
    renderChat(messages);
    await screen.findByText('Photo unavailable');

    const quote = screen.getByLabelText('Reply to You: Photo. Jump to original message');
    act(() => {
      fireEvent.press(quote);
    });

    // Inverted order is [m2, p1] -> p1 is at index 1.
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      index: 1,
      animated: true,
      viewPosition: 0.5,
    });

    const photoRowStyle = StyleSheet.flatten(screen.getByTestId('message-row-p1').props.style);
    expect(photoRowStyle.backgroundColor).toBe(palettes.dark.messageHighlight);

    act(() => {
      jest.advanceTimersByTime(JUMP_HIGHLIGHT_DURATION_MS);
    });
    expect(StyleSheet.flatten(screen.getByTestId('message-row-p1').props.style).backgroundColor).toBeUndefined();
  });

  it('falls back to scrollToOffset on onScrollToIndexFailed and performs bounded retries with unmount cleanup', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'm1', text: 'First', timestamp: 1000 }),
      textMsg({ id: 'm2', text: 'Second', timestamp: 2000 }),
      textMsg({ id: 'm3', text: 'Third', timestamp: 3000 }),
      textMsg({
        id: 'm4',
        text: 'Reply',
        isSent: true,
        timestamp: 4000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'First' },
      }),
    ];
    const { unmount } = renderChat(messages);

    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: First. Jump to original message'));
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);

    // First failure -> scrollToOffset + retry #1
    act(() => {
      lastFlatListProps.onScrollToIndexFailed({
        index: 3,
        highestMeasuredFrameIndex: 1,
        averageItemLength: 80,
      });
    });
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 240, animated: true });

    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(2);
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({
      index: 3,
      animated: true,
      viewPosition: 0.5,
    });

    // Exhaust retries #2 and #3, then verify #4 does not call scrollToOffset or schedule another scrollToIndex
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        lastFlatListProps.onScrollToIndexFailed({
          index: 3,
          highestMeasuredFrameIndex: 1,
          averageItemLength: 80,
        });
      });
      act(() => {
        jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS);
      });
    }
    // 1 initial + 3 bounded retries = 4 total scrollToIndex calls, 3 scrollToOffset calls
    expect(mockScrollToIndex).toHaveBeenCalledTimes(4);
    expect(mockScrollToOffset).toHaveBeenCalledTimes(3);

    // Start a fresh jump and unmount before its retry/highlight timers fire
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: First. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({
        index: 3,
        highestMeasuredFrameIndex: 1,
        averageItemLength: 80,
      });
    });
    const callsBeforeUnmount = mockScrollToIndex.mock.calls.length;
    unmount();
    act(() => {
      jest.advanceTimersByTime(JUMP_HIGHLIGHT_DURATION_MS + SCROLL_RETRY_DELAY_MS);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(callsBeforeUnmount);
  });

  it('guards onScrollToIndexFailed against zero/NaN averageItemLength and stale callbacks after a rapid second jump', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'm1', text: 'Target A', isSent: false, timestamp: 1000 }),
      textMsg({ id: 'm2', text: 'Middle', isSent: false, timestamp: 2000 }),
      textMsg({ id: 'm3', text: 'Target B', isSent: true, timestamp: 3000 }),
      textMsg({
        id: 'm4',
        text: 'Reply to A',
        isSent: true,
        timestamp: 4000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Target A' },
      }),
      textMsg({
        id: 'm5',
        text: 'Reply to B',
        isSent: false,
        timestamp: 5000,
        replyTo: { id: 'm3', author: 'You', snippet: 'Target B' },
      }),
    ];
    renderChat(messages);
    // Inverted order: [m5(0), m4(1), m3(2), m2(3), m1(4)]

    // Without an active jump, onScrollToIndexFailed is a no-op
    act(() => {
      lastFlatListProps.onScrollToIndexFailed({
        index: 4,
        highestMeasuredFrameIndex: 0,
        averageItemLength: 80,
      });
    });
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Jump to A (index 4), test averageItemLength: 0 -> fallback item height
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Target A. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({
        index: 4,
        highestMeasuredFrameIndex: 0,
        averageItemLength: 0,
      });
    });
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({
      offset: FALLBACK_ITEM_HEIGHT * 4,
      animated: true,
    });

    // Test averageItemLength: NaN -> fallback item height
    act(() => {
      lastFlatListProps.onScrollToIndexFailed({
        index: 4,
        highestMeasuredFrameIndex: 0,
        averageItemLength: Number.NaN,
      });
    });
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({
      offset: FALLBACK_ITEM_HEIGHT * 4,
      animated: true,
    });

    // Rapid jump A -> jump B (index 2): stale failure callback reporting A's outdated index (4)
    // must scroll to B's current index (2), not A's index (4)
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to You: Target B. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({
        index: 4,
        highestMeasuredFrameIndex: 0,
        averageItemLength: 80,
      });
    });
    expect(mockScrollToOffset).toHaveBeenLastCalledWith({
      offset: 80 * 2,
      animated: true,
    });

    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS);
    });
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({
      index: 2,
      animated: true,
      viewPosition: 0.5,
    });
  });

  it('clears active highlight and pending scroll retry timer when peer changes', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'm1', text: 'Original', isSent: false, timestamp: 1000 }),
      textMsg({
        id: 'm2',
        text: 'Reply',
        isSent: true,
        timestamp: 2000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Original' },
      }),
    ];
    const { rerender } = renderChat(messages, { peer: 'peer-1' });

    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Original. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({
        index: 1,
        highestMeasuredFrameIndex: 0,
        averageItemLength: 80,
      });
    });
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style).backgroundColor).toBe(
      palettes.dark.messageHighlight,
    );
    const scrollCallsBeforeSwitch = mockScrollToIndex.mock.calls.length;

    const { element } = buildChatElement(messages, { peer: 'peer-2' });
    rerender(element);

    // Highlight cleared immediately on peer switch
    expect(
      StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style).backgroundColor,
    ).toBeUndefined();

    // Pending retry timer was canceled and never fires after switching peers
    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS + JUMP_HIGHLIGHT_DURATION_MS);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(scrollCallsBeforeSwitch);
  });

  it('handles missing replyTo.id and deleted target IDs gracefully without scrolling or highlighting', () => {
    const messages = [
      textMsg({
        id: 'm-missing-id',
        text: 'Legacy quote',
        isSent: true,
        replyTo: { author: 'Alice', snippet: 'No id here' },
      }),
      textMsg({
        id: 'm-deleted-target',
        text: 'Reply to deleted',
        isSent: false,
        replyTo: { id: 'deleted-123', author: 'Bob', snippet: 'Gone forever' },
      }),
    ];
    renderChat(messages);

    expect(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: No id here. Jump to original message'));
      fireEvent.press(screen.getByLabelText('Reply to Bob: Gone forever. Jump to original message'));
    }).not.toThrow();

    expect(mockScrollToIndex).not.toHaveBeenCalled();
    expect(mockScrollToOffset).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m-missing-id').props.style).backgroundColor).toBeUndefined();
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m-deleted-target').props.style).backgroundColor).toBeUndefined();
  });

  it('shows a brief polite status toast when jumping to a deleted or unmatched original message and clears it on timer or peer switch', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({
        id: 'm-deleted-target',
        text: 'Reply to deleted',
        isSent: false,
        replyTo: { id: 'deleted-123', author: 'Bob', snippet: 'Gone forever' },
      }),
    ];
    const { rerender, unmount } = renderChat(messages, { peer: 'peer-1' });

    fireEvent.press(screen.getByLabelText('Reply to Bob: Gone forever. Jump to original message'));
    const toast = screen.getByText('Original message is no longer in this chat');
    expect(toast.props.accessibilityLiveRegion).toBe('polite');

    act(() => { jest.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS - 1); });
    expect(screen.getByText('Original message is no longer in this chat')).toBeTruthy();

    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByText('Original message is no longer in this chat')).toBeNull();

    // Peer switch clears active jumpNotice immediately
    fireEvent.press(screen.getByLabelText('Reply to Bob: Gone forever. Jump to original message'));
    expect(screen.getByText('Original message is no longer in this chat')).toBeTruthy();
    rerender(buildChatElement(messages, { peer: 'peer-2' }).element);
    expect(screen.queryByText('Original message is no longer in this chat')).toBeNull();

    // Unmount while timer is active cleans up cleanly
    fireEvent.press(screen.getByLabelText('Reply to Bob: Gone forever. Jump to original message'));
    expect(screen.getByText('Original message is no longer in this chat')).toBeTruthy();
    unmount();
    act(() => { jest.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS + 500); });
  });

  it('calls stopPropagation on quote press/long-press and preserves failed-bubble tap-to-retry and busy a11y state', async () => {
    let resolveRetry!: () => void;
    const onRetry = jest.fn(() => new Promise<void>((resolve) => { resolveRetry = resolve; }));
    const messages = [
      textMsg({ id: 'm1', text: 'Original message', isSent: false, timestamp: 1000 }),
      textMsg({
        id: 'm2',
        text: 'Failed reply',
        isSent: true,
        failed: true,
        timestamp: 2000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Original message' },
      }),
    ];
    renderChat(messages, { onRetry });

    const quote = screen.getByLabelText('Reply to Alice: Original message. Jump to original message');
    const body = () => screen.getByTestId('message-body-m2');
    expect(body().props.accessible).toBe(true);
    expect(body().props.accessibilityRole).toBe('button');
    expect(body().props.accessibilityHint).toBe('Double tap to retry sending');
    expect(body().props.accessibilityLabel).toBe(
      `Reply to Alice: Original message, Failed reply, ${formatMessageTime(2000)}, failed`,
    );

    const pressStopPropagation = jest.fn();
    act(() => {
      fireEvent.press(quote, { stopPropagation: pressStopPropagation });
    });
    expect(pressStopPropagation).toHaveBeenCalledTimes(1);
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      index: 1,
      animated: true,
      viewPosition: 0.5,
    });
    expect(onRetry).not.toHaveBeenCalled();

    // Tapping the message body retries the failed bubble and marks body busy/disabled
    act(() => {
      fireEvent.press(screen.getByText(/Failed reply/));
    });
    expect(onRetry).toHaveBeenCalledWith('peer-1', 'm2');
    expect(body().props.disabled).toBe(true);
    expect(body().props.accessibilityRole).toBe('button');
    expect(body().props.accessibilityState).toEqual({ busy: true, disabled: true });
    expect(body().props.accessibilityLabel).toBe(
      `Reply to Alice: Original message, Failed reply, ${formatMessageTime(2000)}, sending`,
    );

    await act(async () => {
      resolveRetry();
    });
    expect(body().props.disabled).toBe(false);
    expect(body().props.accessibilityRole).toBe('button');
    expect(body().props.accessibilityState).toBeUndefined();

    // Accessibility action on body opens the action sheet
    await act(async () => {
      fireEvent(body(), 'accessibilityAction', { nativeEvent: { actionName: 'options' } });
    });
    expect(screen.getByText('Copy text')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });

    // Long-pressing the quote stops propagation and opens the action sheet
    const longPressStopPropagation = jest.fn();
    await act(async () => {
      fireEvent(quote, 'longPress', { stopPropagation: longPressStopPropagation });
    });
    expect(longPressStopPropagation).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(screen.getByText('Delete unsent message')).toBeTruthy();
  });

  it('clears pending auto-follow on jumpToMessage so content resize does not snap back to latest', () => {
    const original = textMsg({ id: 'm1', text: 'Older original', isSent: false, timestamp: 1000 });
    const reply = textMsg({
      id: 'm2',
      text: 'Reply pointing back',
      isSent: true,
      timestamp: 2000,
      replyTo: { id: 'm1', author: 'Alice', snippet: 'Older original' },
    });
    const arrived = textMsg({ id: 'm3', text: 'Just arrived', isSent: false, timestamp: 3000 });

    const { rerender } = renderChat([original, reply]);
    // Incoming arrival arms followAfterLayout before onContentSizeChange runs.
    rerender(buildChatElement([original, reply, arrived]).element);
    mockScrollToOffset.mockClear();

    // User taps the quote to jump to the older original message.
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Older original. Jump to original message'));
    });
    expect(mockScrollToIndex).toHaveBeenCalledWith({
      index: 2,
      animated: true,
      viewPosition: 0.5,
    });

    // Subsequent layout resize must not snap the list back to offset 0.
    act(() => {
      lastFlatListProps.onContentSizeChange?.(360, 1200);
    });
    expect(mockScrollToOffset).not.toHaveBeenCalled();
  });

  it('suppresses incoming auto-follow through early animated onScroll frames of a quote jump, then resumes after momentum settles near latest', () => {
    const original = textMsg({ id: 'm1', text: 'Older original', isSent: false, timestamp: 1000 });
    const reply = textMsg({
      id: 'm2',
      text: 'Reply pointing back',
      isSent: true,
      timestamp: 2000,
      replyTo: { id: 'm1', author: 'Alice', snippet: 'Older original' },
    });
    const arrivedDuringJump = textMsg({ id: 'm3', text: 'Arrived during jump', isSent: false, timestamp: 3000 });
    const arrivedMidAnimation = textMsg({ id: 'm4', text: 'Arrived mid animation', isSent: false, timestamp: 3500 });
    const arrivedAfterScroll = textMsg({ id: 'm5', text: 'Arrived after scroll', isSent: false, timestamp: 4000 });

    const { rerender } = renderChat([original, reply]);
    mockScrollToOffset.mockClear();

    // User taps quote; onScroll has not reported y > 48 yet (scrolledUpRef is still false).
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Older original. Jump to original message'));
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);

    // Incoming message arrives before onScroll fires: must NOT snap back to offset 0.
    rerender(buildChatElement([original, reply, arrivedDuringJump]).element);
    act(() => {
      lastFlatListProps.onContentSizeChange?.(360, 1200);
    });
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Early animated onScroll frame still within y <= 48 (e.g. iOS/Web without onMomentumScrollBegin):
    // must NOT prematurely clear pendingScrollTargetIdRef and cancel the jump.
    act(() => {
      lastFlatListProps.onScroll?.({ nativeEvent: { contentOffset: { y: 12 } } });
    });
    rerender(buildChatElement([original, reply, arrivedDuringJump, arrivedMidAnimation]).element);
    act(() => {
      lastFlatListProps.onContentSizeChange?.(360, 1260);
    });
    expect(mockScrollToOffset).not.toHaveBeenCalled();

    // Once the scroll animation settles near latest, subsequent incoming arrivals resume auto-follow.
    act(() => {
      lastFlatListProps.onScroll?.({ nativeEvent: { contentOffset: { y: 0 } } });
      lastFlatListProps.onMomentumScrollEnd?.();
    });
    rerender(buildChatElement([original, reply, arrivedDuringJump, arrivedMidAnimation, arrivedAfterScroll]).element);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
  });

  it('cancels a pending onScrollToIndexFailed retry on user drag, Scroll to latest, or sending a message', () => {
    jest.useFakeTimers();
    const m1 = textMsg({ id: 'm1', text: 'Old original', isSent: false, timestamp: 1000 });
    const m2 = textMsg({ id: 'm2', text: 'Middle', isSent: false, timestamp: 2000 });
    const m3 = textMsg({
      id: 'm3',
      text: 'Reply to old',
      isSent: true,
      timestamp: 3000,
      replyTo: { id: 'm1', author: 'Alice', snippet: 'Old original' },
    });
    const { rerender } = renderChat([m1, m2, m3]);

    // 1) User drags before the 150ms retry timer fires.
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Old original. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({ index: 2, highestMeasuredFrameIndex: 0, averageItemLength: 80 });
    });
    const afterDragSetup = mockScrollToIndex.mock.calls.length;
    act(() => {
      lastFlatListProps.onScrollBeginDrag?.();
    });
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style).backgroundColor).toBeUndefined();
    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS * 2);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(afterDragSetup);

    // 2) User taps "Scroll to latest messages" while a 150ms retry timer is pending.
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Old original. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({ index: 2, highestMeasuredFrameIndex: 0, averageItemLength: 80 });
      // Intermediate fallback scroll exposes the scroll-to-bottom button without canceling the retry itself.
      lastFlatListProps.onScroll?.({ nativeEvent: { contentOffset: { y: 160 } } });
    });
    const afterJumpSetup = mockScrollToIndex.mock.calls.length;
    mockScrollToOffset.mockClear();
    act(() => {
      fireEvent.press(screen.getByTestId('chat-scroll-to-bottom'));
    });
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS * 2);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(afterJumpSetup);

    // 3) User sends a new outgoing message while a 150ms retry timer is pending (even before onScroll updates scrolledUpRef).
    act(() => {
      lastFlatListProps.onScroll?.({ nativeEvent: { contentOffset: { y: 0 } } });
      fireEvent.press(screen.getByLabelText('Reply to Alice: Old original. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({ index: 2, highestMeasuredFrameIndex: 0, averageItemLength: 80 });
    });
    const afterSendSetup = mockScrollToIndex.mock.calls.length;
    mockScrollToOffset.mockClear();
    const sent = textMsg({ id: 'm4', text: 'Fresh outgoing', isSent: true, pending: true, timestamp: 4000 });
    rerender(buildChatElement([m1, m2, m3, sent]).element);
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS * 2);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(afterSendSetup);
  });

  it('keeps an active onScrollToIndexFailed retry alive across intermediate onScroll events during fallback scroll', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'm1', text: 'Original target', isSent: false, timestamp: 1000 }),
      textMsg({ id: 'm2', text: 'Middle row', isSent: false, timestamp: 2000 }),
      textMsg({
        id: 'm3',
        text: 'Reply row',
        isSent: true,
        timestamp: 3000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Original target' },
      }),
    ];
    renderChat(messages);

    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Original target. Jump to original message'));
      lastFlatListProps.onScrollToIndexFailed({ index: 2, highestMeasuredFrameIndex: 0, averageItemLength: 80 });
      lastFlatListProps.onScroll?.({ nativeEvent: { contentOffset: { y: 120 } } });
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS);
    });
    expect(mockScrollToIndex).toHaveBeenCalledTimes(2);
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({ index: 2, animated: true, viewPosition: 0.5 });
  });
});

describe('ChatView swipe-to-reply gesture and conflict guards', () => {
  it('handles real RN pre-grant x0=0 via captured pageX and moveX-dx fallback', () => {
    renderChat([textMsg({ id: 'm1', text: 'Real device swipe', isSent: false })]);
    const pan = getPanConfigForRow('m1');

    // Real RN: onStartShouldSetPanResponderCapture fires first with pageX, while gestureState.x0 is 0 pre-grant.
    // Case 1: Touch started in iOS left-edge zone (pageX < 28) -> rejected even with large right dx.
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 12 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({ nativeEvent: { pageX: 52 } }, { dx: 40, dy: 0, x0: 0, moveX: 52 })).toBe(false);

    // Case 2: Touch started outside iOS edge zone (pageX >= 28) with x0 === 0 -> claimed!
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 80 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({ nativeEvent: { pageX: 110 } }, { dx: 30, dy: 2, x0: 0, moveX: 110 })).toBe(true);

    // Clear captured startX via terminate, then verify fallback to moveX - dx when x0 === 0
    act(() => {
      pan.onPanResponderTerminate();
    });
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 0, moveX: 40 })).toBe(false); // 40 - 30 = 10 < 28
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 0, moveX: 130 })).toBe(true); // 130 - 30 = 100 >= 28
  });

  it('swiping a text bubble right past threshold opens reply preview and springs back', () => {
    renderChat([textMsg({ id: 'm1', text: 'Swipe   me\nnow', isSent: false })]);
    const pan = getPanConfigForRow('m1');

    // Never steals taps or long-presses on touch start
    expect(pan.onStartShouldSetPanResponder()).toBe(false);
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 90 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponderCapture()).toBe(false);

    // Valid horizontal right swipe claims responder and prevents termination while dragging
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 22, dy: 2, x0: 0, moveX: 112 })).toBe(true);
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 64, dy: 2, x0: 90, moveX: 154 });
    });
    expect(pan.onPanResponderTerminationRequest()).toBe(false);

    act(() => {
      pan.onPanResponderRelease({}, { dx: 64, dy: 2, x0: 90, moveX: 154 });
    });

    expect(screen.getByText('Replying to Alice')).toBeTruthy();
    expect(screen.getByText('Swipe me now', { normalizer: (text) => text })).toBeTruthy();
    expect(mockSpring).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, useNativeDriver: true }),
    );
    expect(pan.onPanResponderTerminationRequest()).toBe(true);
  });

  it('uses useNativeDriver=false on web and hides decorative indicator from screen readers', () => {
    Platform.OS = 'web';
    renderChat([textMsg({ id: 'm1', text: 'Web message', isSent: false })]);

    const indicator = getIndicatorForRow('m1');
    expect(indicator.props.accessible).toBe(false);
    expect(indicator.props.accessibilityElementsHidden).toBe(true);
    expect(indicator.props.importantForAccessibility).toBe('no-hide-descendants');

    // Transform applies translateX before scale
    const indicatorStyle = StyleSheet.flatten(indicator.props.style);
    expect(Object.keys((indicatorStyle.transform as Record<string, unknown>[])[0])).toEqual(['translateX']);
    expect(Object.keys((indicatorStyle.transform as Record<string, unknown>[])[1])).toEqual(['scale']);

    const pan = getPanConfigForRow('m1');
    act(() => {
      pan.onPanResponderRelease({}, { dx: 20, dy: 0, x0: 80, moveX: 100 });
    });
    expect(mockSpring).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toValue: 0, useNativeDriver: false }),
    );
  });

  it('resets drag state when enabled changes to false mid-drag', () => {
    const onReply = jest.fn();
    const { rerender } = render(
      <SwipeToReplyRow testID="message-row-en" onReply={onReply} enabled>
        <Text>Hello</Text>
      </SwipeToReplyRow>,
    );
    const pan = getPanConfigForRow('en');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 5, dy: 0, x0: 100, moveX: 161 });
    });
    expect(pan.onPanResponderTerminationRequest()).toBe(false);

    rerender(
      <SwipeToReplyRow testID="message-row-en" onReply={onReply} enabled={false}>
        <Text>Hello</Text>
      </SwipeToReplyRow>,
    );
    expect(pan.onPanResponderTerminationRequest()).toBe(true);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130 })).toBe(false);
  });

  it('swiping a photo bubble right past threshold opens reply preview with Photo snippet', async () => {
    renderChat([photoMsg({ id: 'p1', isSent: true })]);
    await screen.findByText('Photo unavailable');
    const pan = getPanConfigForRow('p1');

    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 100 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 20, dy: 0, x0: 0, moveX: 120 })).toBe(true);
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 62, dy: 1, x0: 100, moveX: 162 });
      pan.onPanResponderRelease({}, { dx: 62, dy: 1, x0: 100, moveX: 162 });
    });

    expect(screen.getByText('Replying to You')).toBeTruthy();
    expect(screen.getByText('Photo')).toBeTruthy();
  });

  it('does not trigger reply when released below threshold or terminated mid-swipe', () => {
    renderChat([textMsg({ id: 'm1', text: 'Stay put' })]);
    const pan = getPanConfigForRow('m1');

    // Released below threshold
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 32, dy: 0, x0: 100, moveX: 132 });
      pan.onPanResponderRelease({}, { dx: 32, dy: 0, x0: 100, moveX: 132 });
    });
    expect(screen.queryByText(/Replying to/)).toBeNull();
    expect(mockSpring).toHaveBeenCalledTimes(1);

    // Dragged past threshold then terminated externally
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 70, dy: 0, x0: 100, moveX: 170 });
      pan.onPanResponderTerminate();
    });
    expect(screen.queryByText(/Replying to/)).toBeNull();
    expect(mockSpring).toHaveBeenCalledTimes(2);
  });

  it('rejects conflicting gestures on rendered rows and does not wrap identity-changed notices', () => {
    renderChat([
      textMsg({ id: 'm1', text: 'Regular message' }),
      {
        id: 'notice-1',
        text: '',
        isSent: false,
        timestamp: 2000,
        kind: 'identity-changed',
        fingerprint: '1111 2222',
      },
    ]);

    const pan = getPanConfigForRow('m1');
    // Vertical scroll
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 100 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 15, dy: 24, x0: 0, moveX: 115 })).toBe(false);
    // iOS edge back-swipe
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 12 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 36, dy: 0, x0: 0, moveX: 48 })).toBe(false);
    // Left swipe
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 120 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: -36, dy: 0, x0: 0, moveX: 84 })).toBe(false);
    // Small tap jitter
    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 100 } })).toBe(false);
    expect(pan.onMoveShouldSetPanResponder({}, { dx: 6, dy: 2, x0: 0, moveX: 106 })).toBe(false);

    // identity-changed notice renders without a SwipeToReplyRow wrapper
    expect(screen.getByText('Alice moved')).toBeTruthy();
    expect(screen.queryByTestId('message-row-notice-1')).toBeNull();
  });

  it('hides the reply indicator icon and wrapper from screen readers with aria-hidden and native hide props', () => {
    renderChat([textMsg({ id: 'm1', text: 'Hide indicator' })]);
    const indicator = getIndicatorForRow('m1');
    const icon = indicator.findByType('Icon' as any);

    expect(indicator.props['aria-hidden']).toBe(true);
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
    expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(icon.props['aria-hidden']).toBe(true);
  });

  it('rejects multi-touch and zero-touch gestures while claiming single-touch right swipes', () => {
    renderChat([textMsg({ id: 'm1', text: 'Touch guard' })]);
    const pan = getPanConfigForRow('m1');

    expect(pan.onStartShouldSetPanResponderCapture({ nativeEvent: { pageX: 100 } })).toBe(false);
    expect(
      pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 2 }),
    ).toBe(false);
    expect(
      pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 0 }),
    ).toBe(false);
    expect(
      pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 1 }),
    ).toBe(true);
  });

  it('respects useReducedMotion by snapping translateX directly without spring and skipping indicator scale bounce', async () => {
    mockIsReduceMotionEnabled.mockResolvedValue(true);
    renderChat([textMsg({ id: 'm1', text: 'Reduced motion swipe' })]);
    await act(async () => {
      await Promise.resolve();
    });

    const indicator = getIndicatorForRow('m1');
    const indicatorStyle = StyleSheet.flatten(indicator.props.style);
    const transforms = indicatorStyle.transform as Record<string, unknown>[];
    expect(transforms.some((entry) => 'scale' in entry)).toBe(false);

    const row = screen.getByTestId('message-row-m1');
    const swipeTarget = row.findAllByType('AnimatedView' as any).find((node: any) => node.props.__panConfig);
    const translateX = StyleSheet.flatten(swipeTarget.props.style).transform[0].translateX;
    const pan = swipeTarget.props.__panConfig;

    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 64, dy: 0, x0: 100, moveX: 164, numberActiveTouches: 1 });
      pan.onPanResponderRelease({}, { dx: 64, dy: 0, x0: 100, moveX: 164, numberActiveTouches: 1 });
    });

    expect(mockSpring).not.toHaveBeenCalled();
    expect(translateX.setValue).toHaveBeenLastCalledWith(0);
    expect(screen.getByText('Replying to Alice')).toBeTruthy();

    // Reset cached reduced motion back to false for subsequent tests.
    await act(async () => {
      mockReduceMotionListeners.forEach((listener) => listener(false));
    });
  });

  it('applies userSelect none on the SwipeToReplyRow container on web only', () => {
    Platform.OS = 'ios';
    const { rerender } = renderChat([textMsg({ id: 'm1', text: 'Platform check' })]);
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style).userSelect).toBeUndefined();

    Platform.OS = 'web';
    rerender(buildChatElement([textMsg({ id: 'm1', text: 'Platform check' })]).element);
    expect(StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style).userSelect).toBe('none');
  });

  it('disables swipe-to-reply while heldDraft is active or action sheet is open, and hides Reply in Message Actions during heldDraft', async () => {
    const regular = textMsg({ id: 'm1', text: 'Normal message', isSent: false });
    const held = textMsg({ id: 'm-held', text: 'Held draft', isSent: true, held: true });
    const { rerender } = renderChat([regular]);

    // While action sheet is open, swipe-to-reply is disabled
    const pan = getPanConfigForRow('m1');
    await act(async () => {
      fireEvent(screen.getByText('Normal message'), 'longPress');
    });
    expect(screen.getByText('Reply')).toBeTruthy();
    expect(
      pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 1 }),
    ).toBe(false);
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });
    expect(
      pan.onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 1 }),
    ).toBe(true);

    // While heldDraft is active, swipe-to-reply is disabled and Reply is hidden in Message Actions
    rerender(buildChatElement([regular, held]).element);
    expect(
      getPanConfigForRow('m1').onMoveShouldSetPanResponder({}, { dx: 30, dy: 0, x0: 100, moveX: 130, numberActiveTouches: 1 }),
    ).toBe(false);

    await act(async () => {
      fireEvent(screen.getByText('Normal message'), 'longPress');
    });
    expect(screen.getByText('Copy text')).toBeTruthy();
    expect(screen.queryByText('Reply')).toBeNull();
  });

  it('resets replyingTo, actionMessage, and viewerPhoto when peer changes', async () => {
    const m1 = textMsg({ id: 'm1', text: 'Peer 1 message', isSent: false });
    const p1 = photoMsg({ id: 'p1', isSent: true });
    const onLoadPhoto = jest.fn(async () => '/9j/4AAQ==');
    const { rerender } = renderChat([m1, p1], { peer: 'peer-1', onLoadPhoto });

    await screen.findByLabelText('Sent photo');

    // Open reply preview and action sheet on peer-1
    const pan = getPanConfigForRow('m1');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: 64, dy: 0, x0: 100, moveX: 164, numberActiveTouches: 1 });
      pan.onPanResponderRelease({}, { dx: 64, dy: 0, x0: 100, moveX: 164, numberActiveTouches: 1 });
    });
    expect(screen.getByText('Replying to Alice')).toBeTruthy();

    await act(async () => {
      fireEvent(screen.getByTestId('message-body-m1'), 'longPress');
    });
    expect(screen.getByText('Copy text')).toBeTruthy();

    // Switch to peer-2 -> replyingTo and actionMessage reset immediately
    rerender(buildChatElement([photoMsg({ id: 'p2', isSent: true })], { peer: 'peer-2', onLoadPhoto }).element);
    expect(screen.queryByText('Replying to Alice')).toBeNull();
    expect(screen.queryByText('Copy text')).toBeNull();

    // Open photo viewer on peer-2, then switch to peer-3 -> viewerPhoto resets immediately
    await screen.findByLabelText('Sent photo');
    await act(async () => {
      fireEvent.press(screen.getByHintText('Double tap to view photo'));
    });
    expect(screen.getByLabelText('Close photo')).toBeTruthy();

    rerender(buildChatElement([textMsg({ id: 'm3', text: 'Peer 3 message' })], { peer: 'peer-3', onLoadPhoto }).element);
    expect(screen.queryByLabelText('Close photo')).toBeNull();
  });
});

describe.each<ThemeMode>(['light', 'dark'])('Theme support (%s mode)', (mode) => {
  it('uses themed highlight and swipe indicator tokens', () => {
    const colors = palettes[mode];
    const messages = [
      textMsg({ id: 'm1', text: 'Original', isSent: false, timestamp: 1000 }),
      textMsg({
        id: 'm2',
        text: 'Reply',
        isSent: true,
        timestamp: 2000,
        replyTo: { id: 'm1', author: 'Alice', snippet: 'Original' },
      }),
    ];
    renderChat(messages, {}, mode);

    // Highlight colors on jump
    act(() => {
      fireEvent.press(screen.getByLabelText('Reply to Alice: Original. Jump to original message'));
    });
    const rowStyle = StyleSheet.flatten(screen.getByTestId('message-row-m1').props.style);
    expect(rowStyle.backgroundColor).toBe(colors.messageHighlight);
    expect(rowStyle.borderColor).toBe(colors.messageHighlightBorder);

    // Indicator colors before and after crossing threshold
    const indicatorBefore = getIndicatorForRow('m1');
    const indicatorBeforeStyle = StyleSheet.flatten(indicatorBefore.props.style);
    const iconBefore = indicatorBefore.findByType('Icon' as any);
    expect(indicatorBeforeStyle.backgroundColor).toBe(colors.surfaceContainerHigh);
    expect(iconBefore.props.color).toBe(colors.primary);

    const pan = getPanConfigForRow('m1');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 4, dy: 0, x0: 100, moveX: 160 });
    });

    const indicatorAfter = getIndicatorForRow('m1');
    const indicatorAfterStyle = StyleSheet.flatten(indicatorAfter.props.style);
    const iconAfter = indicatorAfter.findByType('Icon' as any);
    expect(indicatorAfterStyle.backgroundColor).toBe(colors.primaryDim);
    expect(iconAfter.props.color).toBe(colors.onAction);
  });

  it('uses minHeight without fixed height on MessageMeta so 2x scaled timestamps do not overflow', () => {
    const timestamp = new Date(2026, 0, 1, 12, 34).getTime();
    renderChat([textMsg({ id: 'm-meta', text: 'Scaled time', isSent: true, timestamp })], {}, mode);
    const timeNode = screen.getByText('12:34');
    const metaStyle = StyleSheet.flatten(timeNode.parent?.props.style);
    expect(metaStyle.minHeight).toBe(21);
    expect(metaStyle.height).toBeUndefined();
  });
});

describe('Cross-device reply author resolution, alias privacy, and wireId tap-to-jump', () => {
  it('replying to your own message shows You on sender phone and sender name (not You) on recipient phone', () => {
    // Sender (Alice) composes a reply to her own message with wireId
    const { onSend, unmount } = renderChat(
      [textMsg({ id: 'alice-local-1', wireId: '501', text: 'My earlier thought', isSent: true, timestamp: 1000 })],
      { chatPartnerName: 'Bob', username: 'bob123', ownUsername: 'alice' },
    );

    const pan = getPanConfigForRow('alice-local-1');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
      pan.onPanResponderRelease({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
    });

    expect(screen.getByText('Replying to You')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Follow-up');
    fireEvent.press(screen.getByLabelText('Send message'));

    expect(onSend).toHaveBeenCalledWith('Follow-up', {
      id: '501',
      owner: 'self',
      author: '@alice',
      snippet: 'My earlier thought',
    });
    const sentReply = jest.mocked(onSend).mock.calls[0][1];
    unmount();

    // On sender's (Alice's) device, the sent reply quote displays 'You'
    const senderView = renderChat(
      [
        textMsg({ id: 'alice-local-1', wireId: '501', text: 'My earlier thought', isSent: true, timestamp: 1000 }),
        textMsg({ id: 'alice-local-2', wireId: '502', text: 'Follow-up', isSent: true, timestamp: 2000, replyTo: sentReply }),
      ],
      { chatPartnerName: 'Bob', username: 'bob123', ownUsername: 'alice' },
    );
    expect(senderView.getByLabelText('Reply to You: My earlier thought. Jump to original message')).toBeTruthy();
    expect(senderView.getByText('You')).toBeTruthy();
    senderView.unmount();

    // On recipient's (Bob's) device, where Bob named Alice 'Work Alice', the received quote shows 'Work Alice' — NOT 'You'
    renderChat(
      [
        textMsg({ id: 'bob-local-1', wireId: '501', text: 'My earlier thought', isSent: false, timestamp: 1000 }),
        textMsg({ id: 'bob-local-2', wireId: '502', text: 'Follow-up', isSent: false, timestamp: 2000, replyTo: sentReply }),
      ],
      { chatPartnerName: 'Work Alice', username: 'alice', ownUsername: 'bob123' },
    );
    expect(screen.getByLabelText('Reply to Work Alice: My earlier thought. Jump to original message')).toBeTruthy();
    expect(screen.getByText('Work Alice')).toBeTruthy();
    expect(screen.queryByText('You')).toBeNull();
  });

  it('replying to peer after renaming peer locally never leaks private alias in onSend and shows You on recipient phone', () => {
    // Alice renamed Bob locally to 'Annoying Boss'
    const { onSend, unmount } = renderChat(
      [textMsg({ id: 'alice-recv-1', wireId: '601', text: 'Finish the report', isSent: false, timestamp: 1000 })],
      { chatPartnerName: 'Annoying Boss', username: 'bob123', ownUsername: 'alice' },
    );

    const pan = getPanConfigForRow('alice-recv-1');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
      pan.onPanResponderRelease({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
    });

    // Local preview still shows Alice's private nickname
    expect(screen.getByText('Replying to Annoying Boss')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Will do');
    fireEvent.press(screen.getByLabelText('Send message'));

    expect(onSend).toHaveBeenCalledWith('Will do', {
      id: '601',
      owner: 'peer',
      author: '@bob123',
      snippet: 'Finish the report',
    });
    const sentReply = jest.mocked(onSend).mock.calls[0][1];
    expect(JSON.stringify(sentReply)).not.toContain('Annoying Boss');
    unmount();

    // Even without a peer username, private alias is replaced with empty string, never chatPartnerName
    const noUsername = renderChat(
      [textMsg({ id: 'alice-recv-2', wireId: '602', text: 'Ping', isSent: false, timestamp: 1000 })],
      { chatPartnerName: 'Secret Nickname', username: undefined, ownUsername: 'alice' },
    );
    const panNoUser = getPanConfigForRow('alice-recv-2');
    act(() => {
      panNoUser.onPanResponderGrant();
      panNoUser.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
      panNoUser.onPanResponderRelease({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
    });
    expect(screen.getByText('Replying to Secret Nickname')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Pong');
    fireEvent.press(screen.getByLabelText('Send message'));
    expect(noUsername.onSend).toHaveBeenCalledWith('Pong', {
      id: '602',
      owner: 'peer',
      author: '',
      snippet: 'Ping',
    });
    expect(JSON.stringify(jest.mocked(noUsername.onSend).mock.calls[0][1])).not.toContain('Secret Nickname');
    noUsername.unmount();

    // On Bob's (recipient's) phone, Alice's reply to Bob's message renders 'You' (not alias, not '@bob123')
    renderChat(
      [
        textMsg({ id: 'bob-sent-1', wireId: '601', text: 'Finish the report', isSent: true, timestamp: 1000 }),
        textMsg({ id: 'bob-recv-2', wireId: '603', text: 'Will do', isSent: false, timestamp: 2000, replyTo: sentReply }),
      ],
      { chatPartnerName: 'Alice', username: 'alice', ownUsername: 'bob123' },
    );
    expect(screen.getByLabelText('Reply to You: Finish the report. Jump to original message')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
    expect(screen.queryByText('Annoying Boss')).toBeNull();
    expect(screen.queryByText('@bob123')).toBeNull();
  });

  it('recipient tap-to-jump locates and highlights the original text message via wireId (including scroll retry)', () => {
    jest.useFakeTimers();
    const messages = [
      textMsg({ id: 'bob-local-orig', wireId: '701', text: 'Original text on Bob phone', isSent: true, timestamp: 1000 }),
      textMsg({ id: 'bob-local-mid', wireId: '702', text: 'Later chatter', isSent: false, timestamp: 2000 }),
      textMsg({
        id: 'bob-local-reply',
        wireId: '703',
        text: 'Replying from Alice',
        isSent: false,
        timestamp: 3000,
        replyTo: { id: '701', owner: 'peer', author: '@bob123', snippet: 'Original text on Bob phone' },
      }),
    ];
    renderChat(messages, { chatPartnerName: 'Alice' });

    // Inverted list: [bob-local-reply(0), bob-local-mid(1), bob-local-orig(2)]
    const quote = screen.getByTestId('reply-quote-bob-local-reply');
    act(() => {
      fireEvent.press(quote);
    });

    expect(mockScrollToIndex).toHaveBeenCalledWith({
      index: 2,
      animated: true,
      viewPosition: 0.5,
    });

    // Highlights the row keyed by its local id ('bob-local-orig'), not by wireId
    expect(StyleSheet.flatten(screen.getByTestId('message-row-bob-local-orig').props.style).backgroundColor).toBe(
      palettes.dark.messageHighlight,
    );

    // onScrollToIndexFailed retry also resolves the target row
    act(() => {
      lastFlatListProps.onScrollToIndexFailed({
        index: 2,
        highestMeasuredFrameIndex: 0,
        averageItemLength: 80,
      });
    });
    expect(mockScrollToOffset).toHaveBeenCalledWith({ offset: 160, animated: true });
    act(() => {
      jest.advanceTimersByTime(SCROLL_RETRY_DELAY_MS);
    });
    expect(mockScrollToIndex).toHaveBeenLastCalledWith({
      index: 2,
      animated: true,
      viewPosition: 0.5,
    });

    act(() => {
      jest.advanceTimersByTime(JUMP_HIGHLIGHT_DURATION_MS);
    });
    expect(
      StyleSheet.flatten(screen.getByTestId('message-row-bob-local-orig').props.style).backgroundColor,
    ).toBeUndefined();
  });

  it('upgrades replyingTo.id to wireId if confirmed before send and clears preview when target is deleted', async () => {
    const onSend = jest.fn();
    const onDeleteMessage = jest.fn(async () => {});
    const pendingMsg = textMsg({ id: 'local-pending-1', text: 'Still sending', isSent: true, pending: true });
    const confirmedMsg = textMsg({ id: 'local-pending-1', wireId: '888', text: 'Still sending', isSent: true });

    const { rerender } = renderChat([pendingMsg], { onSend, onDeleteMessage, ownUsername: 'alice' });
    const pan = getPanConfigForRow('local-pending-1');
    act(() => {
      pan.onPanResponderGrant();
      pan.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
      pan.onPanResponderRelease({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
    });
    expect(screen.getByText('Replying to You')).toBeTruthy();

    // Message confirms and receives wireId before user taps Send
    const { element } = buildChatElement([confirmedMsg], { onSend, onDeleteMessage, ownUsername: 'alice' });
    rerender(element);

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Now with wireId');
    fireEvent.press(screen.getByLabelText('Send message'));
    expect(onSend).toHaveBeenCalledWith('Now with wireId', {
      id: '888',
      owner: 'self',
      author: '@alice',
      snippet: 'Still sending',
    });

    // Replying to a confirmed message (replyingTo.id === wireId) and deleting it clears the reply preview
    const pan2 = getPanConfigForRow('local-pending-1');
    act(() => {
      pan2.onPanResponderGrant();
      pan2.onPanResponderMove({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
      pan2.onPanResponderRelease({}, { dx: SWIPE_REPLY_THRESHOLD + 8, dy: 0, x0: 100, moveX: 164 });
    });
    expect(screen.getByText('Replying to You')).toBeTruthy();

    await act(async () => {
      fireEvent(screen.getByTestId('message-body-local-pending-1'), 'longPress');
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Delete locally'));
    });
    expect(onDeleteMessage).toHaveBeenCalledWith('peer-1', 'local-pending-1');
    expect(screen.queryByText('Replying to You')).toBeNull();
  });
});
