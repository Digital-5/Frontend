import { Children, isValidElement, type ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import ChatOverview, { formatChatListTime, type Chat } from '../src/views/ChatOverview';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

let mockScrollViewMountSeq = 0;

jest.mock('react-native', () => {
  const React = require('react');
  return {
    View: 'View',
    Text: 'Text',
    Image: 'Image',
    TextInput: 'TextInput',
    ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ScrollView: ({ children, ...props }: any) => {
      const [mountId] = React.useState(() => ++mockScrollViewMountSeq);
      return React.createElement('ScrollView', { ...props, mountId }, children);
    },
    Modal: ({ visible, children, ...props }: any) =>
      React.createElement('Modal', { visible, ...props }, visible ? children : null),
    TouchableOpacity: 'TouchableOpacity',
    Pressable: 'Pressable',
    FlatList: ({ data, renderItem, ListHeaderComponent, ListEmptyComponent, ...props }: any) =>
      React.createElement(
        'FlatList',
        props,
        ListHeaderComponent ?? null,
        data.length === 0
          ? (typeof ListEmptyComponent === 'function' ? ListEmptyComponent() : ListEmptyComponent ?? null)
          : data.map((item: any) =>
            React.createElement(React.Fragment, { key: item.id ?? item.uuid }, renderItem({ item }))),
      ),
    StyleSheet: {
      create: (s: unknown) => s,
      flatten: (s: unknown) =>
        Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s,
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android },
    AccessibilityInfo: {
      isReduceMotionEnabled: jest.fn(async () => true),
      addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    },
    useColorScheme: () => 'dark',
    useWindowDimensions: jest.fn(() => ({ width: 384, height: 832, scale: 2, fontScale: 1 })),
  };
});

jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ top: 0, bottom: 0, left: 0, right: 0 })),
}));
jest.mock('../src/components', () => ({ Icon: 'Icon' }));
jest.mock('../assets/profile.jpeg', () => 1);

let latestOnBarcodeScanned: ((_event: { data: string }) => void) | undefined;

jest.mock('expo-camera', () => {
  const React = require('react');
  const MockCameraView = Object.assign(
    (props: any) => {
      latestOnBarcodeScanned = props.onBarcodeScanned;
      return React.createElement('CameraView', props);
    },
    {
      isModernBarcodeScannerAvailable: false,
      onModernBarcodeScanned: jest.fn(() => ({ remove: jest.fn() })),
      launchScanner: jest.fn(async () => {}),
      dismissScanner: jest.fn(async () => {}),
    },
  );
  return {
    CameraView: MockCameraView,
    useCameraPermissions: jest.fn(),
  };
});

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const makeChat = (overrides: Partial<Chat> = {}): Chat => ({
  uuid: 'peer-1',
  username: 'alice',
  name: 'Alice',
  lastMessage: 'Hey!',
  timestamp: '12:00',
  avatar: 1,
  unreadCount: 0,
  ...overrides,
});

function renderOverview(overrides: Partial<Parameters<typeof ChatOverview>[0]> = {}) {
  const onAddingChatChange = jest.fn();
  const onAddChat = jest.fn(async () => {});
  const onChatPress = jest.fn();
  const onClearChat = jest.fn(async () => {});
  const onDeleteChat = jest.fn(async () => {});
  const utils = render(
    <ChatOverview
      chats={[makeChat()]}
      isAddingChat={false}
      onAddingChatChange={onAddingChatChange}
      onAddChat={onAddChat}
      onOpenSettings={jest.fn()}
      onOpenProfile={jest.fn()}
      onChatPress={onChatPress}
      onClearChat={onClearChat}
      onDeleteChat={onDeleteChat}
      {...overrides}
    />,
  );
  return { ...utils, onAddingChatChange, onAddChat, onChatPress, onClearChat, onDeleteChat };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockScrollViewMountSeq = 0;
  latestOnBarcodeScanned = undefined;
  (CameraView as any).isModernBarcodeScannerAvailable = false;
  jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
  jest.mocked(useWindowDimensions).mockReturnValue({ width: 384, height: 832, scale: 2, fontScale: 1 });
  jest.mocked(useCameraPermissions).mockReturnValue([
    { granted: true, canAskAgain: true, expires: 'never' as const, status: 'granted' as any },
    jest.fn(async () => ({ granted: true, canAskAgain: true, expires: 'never' as const, status: 'granted' as any })),
    jest.fn(),
  ]);
});

describe('ChatOverview Add Chat Android Back mid-lookup', () => {
  it('ignores modal onRequestClose while manual username lookup is busy and allows it once settled', async () => {
    let rejectLookup!: (_err: Error) => void;
    const onAddChat = jest.fn(() => new Promise<void>((_res, rej) => { rejectLookup = rej; }));
    const { onAddingChatChange } = renderOverview({ isAddingChat: true, onAddChat });

    const addChatModal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.presentationStyle === 'pageSheet');
    expect(addChatModal).toBeDefined();

    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');
    act(() => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });

    // Android hardware Back while lookup is still in flight must be ignored.
    act(() => {
      addChatModal!.props.onRequestClose();
    });
    expect(onAddingChatChange).not.toHaveBeenCalled();

    // Once the lookup settles, Back dismisses the modal again.
    await act(async () => {
      rejectLookup(new Error('Lookup failed'));
    });
    act(() => {
      addChatModal!.props.onRequestClose();
    });
    expect(onAddingChatChange).toHaveBeenCalledTimes(1);
    expect(onAddingChatChange).toHaveBeenCalledWith(false);
  });

  it('ignores modal onRequestClose while QR scan lookup is busy and unblocks after completion', async () => {
    let resolveLookup!: () => void;
    const onAddChat = jest.fn(() => new Promise<void>((res) => { resolveLookup = res; }));
    const { onAddingChatChange } = renderOverview({ isAddingChat: true, onAddChat, ownUsername: 'myname' });

    const addChatModal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.presentationStyle === 'pageSheet');
    expect(addChatModal).toBeDefined();

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    act(() => {
      latestOnBarcodeScanned?.({ data: 'd5:contact:v1?u=bob123' });
    });

    act(() => {
      addChatModal!.props.onRequestClose();
    });
    expect(onAddingChatChange).not.toHaveBeenCalled();

    await act(async () => {
      resolveLookup();
    });
    act(() => {
      addChatModal!.props.onRequestClose();
    });
    expect(onAddingChatChange).toHaveBeenCalledWith(false);
  });

  it('resets busy guard when Add Chat modal closes externally mid-lookup and reopens', () => {
    const onAddChat = jest.fn(() => new Promise<void>(() => {}));
    const { rerender, onAddingChatChange } = renderOverview({ isAddingChat: true, onAddChat });

    fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice99');
    act(() => {
      fireEvent.press(screen.getByTestId('add-chat-submit'));
    });

    // External close (unmounts AddChatView) and reopen.
    rerender(
      <ChatOverview
        chats={[makeChat()]}
        isAddingChat={false}
        onAddingChatChange={onAddingChatChange}
        onAddChat={onAddChat}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
      />,
    );
    rerender(
      <ChatOverview
        chats={[makeChat()]}
        isAddingChat
        onAddingChatChange={onAddingChatChange}
        onAddChat={onAddChat}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
      />,
    );

    const addChatModal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.presentationStyle === 'pageSheet');
    act(() => {
      addChatModal!.props.onRequestClose();
    });
    expect(onAddingChatChange).toHaveBeenCalledWith(false);
  });
});

describe('ChatOverview whitespace search empty state & live region', () => {
  it('renders "No chats yet" and "Start a new conversation" for whitespace-only input on an empty list', () => {
    renderOverview({ chats: [] });

    fireEvent.changeText(screen.getByLabelText('Search chats'), '   ');
    expect(screen.getByText('No chats yet')).toBeTruthy();
    expect(screen.getByText('Start a new conversation')).toBeTruthy();
    expect(screen.queryByText('No matching chats')).toBeNull();
    expect(screen.queryByText('Try a different search term')).toBeNull();
  });

  it('keeps showing all chats when search input contains only whitespace', () => {
    renderOverview({
      chats: [
        makeChat({ uuid: 'p1', name: 'Alice' }),
        makeChat({ uuid: 'p2', name: 'Bob', username: 'bob' }),
      ],
    });

    fireEvent.changeText(screen.getByLabelText('Search chats'), '   \t  ');
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();
    expect(screen.queryByText('No matching chats')).toBeNull();
  });

  it('announces no-results status with accessibilityLiveRegion="polite" when a trimmed query matches no chats', () => {
    renderOverview({ chats: [makeChat({ name: 'Alice', username: 'alice' })] });

    fireEvent.changeText(screen.getByLabelText('Search chats'), '   zzz   ');
    const status = screen.getByText('No matching chats');
    expect(status).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(screen.getByText('Try a different search term')).toBeTruthy();
  });
});

describe('formatChatListTime', () => {
  const now = new Date(2026, 11, 23, 15, 30).getTime(); // Wed Dec 23 2026 15:30 local

  it('returns empty string for non-positive or non-finite timestamps', () => {
    expect(formatChatListTime(0, now)).toBe('');
    expect(formatChatListTime(-1, now)).toBe('');
    expect(formatChatListTime(-86_400_000, now)).toBe('');
    expect(formatChatListTime(Number.NaN, now)).toBe('');
  });

  it('formats same-day timestamps as localized HH:MM', () => {
    const earlierToday = new Date(2026, 11, 23, 9, 5);
    expect(formatChatListTime(earlierToday.getTime(), now)).toBe(
      earlierToday.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    );

    const midnightToday = new Date(2026, 11, 23, 0, 0);
    expect(formatChatListTime(midnightToday.getTime(), now)).toBe(
      midnightToday.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    );
  });

  it('formats yesterday as "Yesterday", including across midnight and year boundaries', () => {
    const yesterday = new Date(2026, 11, 22, 23, 55).getTime();
    expect(formatChatListTime(yesterday, new Date(2026, 11, 23, 0, 5).getTime())).toBe('Yesterday');

    const newYearsEve = new Date(2026, 11, 31, 23, 50).getTime();
    const newYearsDay = new Date(2027, 0, 1, 0, 10).getTime();
    expect(formatChatListTime(newYearsEve, newYearsDay)).toBe('Yesterday');
  });

  it('formats timestamps 2 to 6 days ago as short weekday', () => {
    const twoDaysAgo = new Date(2026, 11, 21, 18, 0);
    expect(formatChatListTime(twoDaysAgo.getTime(), now)).toBe(
      twoDaysAgo.toLocaleDateString([], { weekday: 'short' }),
    );

    const sixDaysAgo = new Date(2026, 11, 17, 10, 0);
    expect(formatChatListTime(sixDaysAgo.getTime(), now)).toBe(
      sixDaysAgo.toLocaleDateString([], { weekday: 'short' }),
    );
  });

  it('formats timestamps 7 or more days ago as short month + day', () => {
    const sevenDaysAgo = new Date(2026, 11, 16, 15, 30);
    expect(formatChatListTime(sevenDaysAgo.getTime(), now)).toBe(
      sevenDaysAgo.toLocaleDateString([], { month: 'short', day: 'numeric' }),
    );

    const lastMonth = new Date(2026, 10, 3, 8, 15);
    expect(formatChatListTime(lastMonth.getTime(), now)).toBe(
      lastMonth.toLocaleDateString([], { month: 'short', day: 'numeric' }),
    );
  });

  it('defaults now to current time when omitted', () => {
    const current = new Date();
    expect(formatChatListTime(current.getTime())).toBe(
      current.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    );
  });
});

describe('ChatOverview unread discoverability & accessibility labels', () => {
  it('sets explicit accessibilityLabel on each chat row Pressable and omits empty segments', () => {
    const alice = makeChat({ uuid: 'p1', name: 'Alice', unreadCount: 3, timestamp: '12:00', lastMessage: 'Hey!' });
    const bob = makeChat({ uuid: 'p2', name: 'Bob', username: 'bob', unreadCount: 0, timestamp: 'Yesterday', lastMessage: 'See you soon' });
    const carol = makeChat({ uuid: 'p3', name: 'Carol', username: 'carol', unreadCount: 2, timestamp: '', lastMessage: '' });
    const dave = makeChat({ uuid: 'p4', name: 'Dave', username: 'dave', unreadCount: 0, timestamp: '', lastMessage: 'Hello' });

    const { onChatPress } = renderOverview({ chats: [alice, bob, carol, dave] });

    const aliceRow = screen.getByRole('button', { name: 'Alice, 3 unread, 12:00, Hey!' });
    expect(aliceRow.type).toBe(Pressable);
    expect(screen.getByRole('button', { name: 'Bob, Yesterday, See you soon' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Carol, 2 unread' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Dave, Hello' })).toBeTruthy();

    fireEvent.press(aliceRow);
    expect(onChatPress).toHaveBeenCalledWith(alice);
  });

  it('marks the unread badge decorative and caps displayed count at 99+', () => {
    renderOverview({
      chats: [
        makeChat({ uuid: 'p1', name: 'Alice', unreadCount: 99, timestamp: '12:00', lastMessage: 'Almost' }),
        makeChat({ uuid: 'p2', name: 'Bob', username: 'bob', unreadCount: 100, timestamp: '12:05', lastMessage: 'Exact cap' }),
        makeChat({ uuid: 'p3', name: 'Carol', username: 'carol', unreadCount: 150, timestamp: '12:10', lastMessage: 'Busy' }),
      ],
    });

    const badge99 = screen.getByText('99', { includeHiddenElements: true }).parent;
    expect(badge99).toHaveProp('aria-hidden', true);
    expect(badge99).toHaveProp('importantForAccessibility', 'no-hide-descendants');

    const cappedBadges = screen.getAllByText('99+', { includeHiddenElements: true });
    expect(cappedBadges).toHaveLength(2);
    for (const textNode of cappedBadges) {
      expect(textNode.parent).toHaveProp('aria-hidden', true);
      expect(textNode.parent).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    }

    // Screen reader labels still announce exact unread counts.
    expect(screen.getByRole('button', { name: 'Bob, 100 unread, 12:05, Exact cap' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Carol, 150 unread, 12:10, Busy' })).toBeTruthy();
  });

  it('sets Chats header accessible label to reflect total unread conversations when > 0', () => {
    const { rerender } = renderOverview({
      chats: [
        makeChat({ uuid: 'p1', name: 'Alice', unreadCount: 3 }),
        makeChat({ uuid: 'p2', name: 'Bob', username: 'bob', unreadCount: 5 }),
        makeChat({ uuid: 'p3', name: 'Carol', username: 'carol', unreadCount: 0 }),
      ],
    });

    const headerWithUnread = screen.getByRole('header', { name: 'Chats, 2 unread' });
    expect(headerWithUnread).toBeTruthy();

    rerender(
      <ChatOverview
        chats={[makeChat({ uuid: 'p1', name: 'Alice', unreadCount: 0 })]}
        isAddingChat={false}
        onAddingChatChange={jest.fn()}
        onAddChat={jest.fn(async () => {})}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
      />,
    );

    const headerNoUnread = screen.getByRole('header', { name: 'Chats' });
    expect(headerNoUnread).toBeTruthy();
    expect(screen.queryByLabelText(/unread/i)).toBeNull();
  });
});

describe('ChatOverview large-text safety', () => {
  it('wraps options and confirmation actionSheet content in a ScrollView with maxHeight 85%', async () => {
    const longName = 'A'.repeat(60);
    const longChat = makeChat({ uuid: 'p-long', name: longName, username: 'longuser' });
    jest.mocked(useWindowDimensions).mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });

    renderOverview({ chats: [longChat] });

    // Options sheet
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: `Chat options for ${longName}` }));
    });
    const optionsScroll = screen.UNSAFE_getByType(ScrollView);
    expect(StyleSheet.flatten(optionsScroll.props.style)).toMatchObject({ maxHeight: '85%' });
    expect(screen.getByText('Clear chat history')).toBeTruthy();

    // Clear confirmation sheet
    await act(async () => {
      fireEvent.press(screen.getByText('Clear chat history'));
    });
    const clearConfirmScroll = screen.UNSAFE_getByType(ScrollView);
    expect(StyleSheet.flatten(clearConfirmScroll.props.style)).toMatchObject({ maxHeight: '85%' });
    expect(screen.getByText(new RegExp(`Remove all messages in your chat with ${longName}`))).toBeTruthy();

    // Dismiss and verify Delete confirmation sheet too
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: `Chat options for ${longName}` }));
    });
    await act(async () => {
      fireEvent.press(screen.getByText('Delete chat'));
    });
    const deleteConfirmScroll = screen.UNSAFE_getByType(ScrollView);
    expect(StyleSheet.flatten(deleteConfirmScroll.props.style)).toMatchObject({ maxHeight: '85%' });
    expect(screen.getByText(new RegExp(`Delete your chat with ${longName}`))).toBeTruthy();
  });

  it('renders connectionNotice in a full-width strip below the header and updates list top padding via onLayout', () => {
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 24, bottom: 16, left: 0, right: 0 });
    const notice = (
      <Pressable testID="offline-notice" accessibilityRole="button">
        <Text>Offline · Retry</Text>
      </Pressable>
    );

    const { rerender } = renderOverview({ connectionNotice: notice });

    // Must not be squeezed inside the fixed-height BlurView header.
    const header = screen.UNSAFE_getByType(BlurView);
    expect(() => header.findByProps({ testID: 'offline-notice' })).toThrow();

    // Rendered in dedicated full-width strip immediately below header (HEADER_HEIGHT = 24 + 64 = 88).
    const strip = screen.getByTestId('chat-overview-connection-notice');
    expect(strip.findByProps({ testID: 'offline-notice' })).toBeTruthy();
    expect(StyleSheet.flatten(strip.props.style)).toMatchObject({
      position: 'absolute',
      left: 0,
      right: 0,
      top: 88,
    });

    const list = screen.UNSAFE_getByType(FlatList);
    expect(StyleSheet.flatten(list.props.contentContainerStyle)).toMatchObject({
      paddingTop: 100, // 88 + 12
    });

    // Firing onLayout updates FlatList top padding by Math.ceil(height).
    act(() => {
      fireEvent(strip, 'layout', { nativeEvent: { layout: { height: 52.3 } } });
    });
    expect(StyleSheet.flatten(screen.UNSAFE_getByType(FlatList).props.contentContainerStyle)).toMatchObject({
      paddingTop: 153, // 88 + 53 + 12
    });

    // Clearing connectionNotice removes the strip and restores default top padding.
    rerender(
      <ChatOverview
        chats={[makeChat()]}
        connectionNotice={undefined}
        isAddingChat={false}
        onAddingChatChange={jest.fn()}
        onAddChat={jest.fn(async () => {})}
        onOpenSettings={jest.fn()}
        onOpenProfile={jest.fn()}
      />,
    );
    expect(screen.queryByTestId('chat-overview-connection-notice')).toBeNull();
    expect(StyleSheet.flatten(screen.UNSAFE_getByType(FlatList).props.contentContainerStyle)).toMatchObject({
      paddingTop: 100,
    });
  });

  it('prevents chatName 0px collapse and chatMeta overflow with Code changed chip and Yesterday at 320px/360px 2x', () => {
    for (const width of [320, 360]) {
      jest.mocked(useWindowDimensions).mockReturnValue({ width, height: 640, scale: 2, fontScale: 2 });
      const { unmount } = renderOverview({
        chats: [
          makeChat({
            uuid: 'p-moved',
            name: 'Alice',
            timestamp: 'Yesterday',
            movedRecently: true,
          }),
          makeChat({
            uuid: 'p-plain',
            name: 'Bob',
            username: 'bob',
            timestamp: 'Yesterday',
            movedRecently: false,
          }),
        ],
      });

      const movedName = screen.getByText('Alice');
      const movedNameStyle = StyleSheet.flatten(movedName.props.style);
      // Must NOT use `flex: 0` (RN Web compiles `flex: 0` to `flex-basis: 0%`, collapsing chatName to 0px).
      expect(movedNameStyle.flex).toBeUndefined();
      expect(movedNameStyle).toMatchObject({
        flexGrow: 0,
        flexShrink: 1,
        flexBasis: 'auto',
        minWidth: 0,
      });

      const plainNameStyle = StyleSheet.flatten(screen.getByText('Bob').props.style);
      expect(plainNameStyle.flex).toBeUndefined();
      expect(plainNameStyle).toMatchObject({
        flexGrow: 1,
        flexShrink: 1,
        flexBasis: 'auto',
        minWidth: 0,
      });

      const chatMeta = movedName.parent!;
      expect(StyleSheet.flatten(chatMeta.props.style)).toMatchObject({
        flexDirection: 'row',
        flexWrap: 'wrap',
        minWidth: 0,
      });

      const chatContent = chatMeta.parent!;
      expect(StyleSheet.flatten(chatContent.props.style)).toMatchObject({
        flex: 1,
        minWidth: 0,
      });

      const chatOpen = chatContent.parent!;
      expect(chatOpen.type).toBe(Pressable);
      const chatOpenStyle = typeof chatOpen.props.style === 'function'
        ? StyleSheet.flatten(chatOpen.props.style({ pressed: false }))
        : StyleSheet.flatten(chatOpen.props.style);
      expect(chatOpenStyle).toMatchObject({
        flex: 1,
        minWidth: 0,
      });

      const chipText = screen.getByText('Code changed');
      expect(StyleSheet.flatten(chipText.props.style)).toMatchObject({
        flexShrink: 1,
      });
      const movedChip = chipText.parent!;
      expect(StyleSheet.flatten(movedChip.props.style)).toMatchObject({
        flexShrink: 1,
        minWidth: 0,
        maxWidth: '100%',
      });

      const timestamps = screen.getAllByText('Yesterday');
      expect(timestamps).toHaveLength(2);
      for (const ts of timestamps) {
        expect(StyleSheet.flatten(ts.props.style)).toMatchObject({
          flexShrink: 1,
          maxWidth: '100%',
        });
      }

      unmount();
    }
  });

  it('uses distinct ScrollView keys across options, clear, and delete actionSheet branches to reset scroll', async () => {
    const findElementKeyByType = (node: ReactNode, targetType: unknown): string | null | undefined => {
      let found: string | null | undefined;
      const visit = (current: ReactNode) => {
        if (found !== undefined || !isValidElement<{ children?: ReactNode }>(current)) return;
        if (current.type === targetType) {
          found = current.key;
          return;
        }
        Children.forEach(current.props.children, visit);
      };
      Children.forEach(node, visit);
      return found;
    };

    const getActionModal = () =>
      screen.UNSAFE_getAllByType(Modal).find((m) => m.props.transparent === true)!;
    const getScrollMountId = () =>
      screen.UNSAFE_getByType(ScrollView).findByType('ScrollView' as any).props.mountId as number;

    renderOverview({ chats: [makeChat({ name: 'Alice' })] });

    // Open options sheet
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    const optionsKey = findElementKeyByType(getActionModal().props.children, ScrollView);
    const optionsMountId = getScrollMountId();
    expect(optionsKey).toBe('options');

    // Transition Options -> Clear confirmation: key must change and ScrollView must remount
    await act(async () => {
      fireEvent.press(screen.getByText('Clear chat history'));
    });
    const clearKey = findElementKeyByType(getActionModal().props.children, ScrollView);
    const clearMountId = getScrollMountId();
    expect(clearKey).toBe('confirm-clear');
    expect(clearKey).not.toBe(optionsKey);
    expect(clearMountId).toBeGreaterThan(optionsMountId);

    // Dismiss, reopen options, transition Options -> Delete confirmation
    await act(async () => {
      fireEvent.press(screen.getByText('Cancel'));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    const reopenedOptionsMountId = getScrollMountId();
    await act(async () => {
      fireEvent.press(screen.getByText('Delete chat'));
    });
    const deleteKey = findElementKeyByType(getActionModal().props.children, ScrollView);
    const deleteMountId = getScrollMountId();
    expect(deleteKey).toBe('confirm-delete');
    expect(deleteKey).not.toBe(optionsKey);
    expect(deleteKey).not.toBe(clearKey);
    expect(deleteMountId).toBeGreaterThan(reopenedOptionsMountId);
  });

  it('omits overflow: hidden from actionSheet ScrollView style so Fabric/Yoga scrolling is not blocked', async () => {
    renderOverview({ chats: [makeChat({ name: 'Alice' })] });

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    const optionsStyle = StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.style);
    expect(optionsStyle.overflow).not.toBe('hidden');
    expect(optionsStyle.overflow).toBeUndefined();

    await act(async () => {
      fireEvent.press(screen.getByText('Clear chat history'));
    });
    const confirmStyle = StyleSheet.flatten(screen.UNSAFE_getByType(ScrollView).props.style);
    expect(confirmStyle.overflow).not.toBe('hidden');
    expect(confirmStyle.overflow).toBeUndefined();
  });
});

describe('ChatOverview Audit #8 accessibility, layout, and confirmation guards', () => {
  it('uses minHeight on BlurView header, >=44x44 targets on header buttons, button roles on Settings/FAB/backdrop, and outline search border', async () => {
    renderOverview({ chats: [makeChat({ name: 'Alice', movedRecently: true })] });

    const header = screen.UNSAFE_getByType(BlurView);
    const headerStyle = StyleSheet.flatten(header.props.style);
    expect(headerStyle.minHeight).toBe(64);
    expect(headerStyle.height).toBeUndefined();

    const profileBtn = screen.getByRole('button', { name: 'My profile' });
    const profileStyle = StyleSheet.flatten(profileBtn.props.style);
    expect(Math.max(profileStyle.width ?? 0, profileStyle.minWidth ?? 0)).toBeGreaterThanOrEqual(44);
    expect(Math.max(profileStyle.height ?? 0, profileStyle.minHeight ?? 0)).toBeGreaterThanOrEqual(44);

    const settingsBtn = screen.getByRole('button', { name: 'Settings' });
    const settingsStyle = StyleSheet.flatten(settingsBtn.props.style);
    expect(Math.max(settingsStyle.width ?? 0, settingsStyle.minWidth ?? 0)).toBeGreaterThanOrEqual(44);
    expect(Math.max(settingsStyle.height ?? 0, settingsStyle.minHeight ?? 0)).toBeGreaterThanOrEqual(44);

    expect(screen.getByRole('button', { name: 'New chat' })).toBeTruthy();

    // Idle search bar border must use colors.outline (>= 3:1 WCAG 1.4.11).
    const searchInput = screen.getByLabelText('Search chats');
    const searchContainerStyle = StyleSheet.flatten(searchInput.parent!.props.style);
    expect(searchContainerStyle.borderColor).toBe(palettes.dark.outline);

    // Open Action Sheet and verify backdrop role + non-focusable (does not steal initial focus).
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    const backdrop = screen.getByRole('button', { name: 'Close chat actions' });
    expect(backdrop).toHaveProp('focusable', false);
    expect(backdrop).toHaveProp('tabIndex', -1);
  });

  it('hides all decorative icons from AXTree and sets explicit accessibilityLabel on Action Sheet buttons', async () => {
    renderOverview({ chats: [makeChat({ name: 'Alice', movedRecently: true })] });
    fireEvent.changeText(screen.getByLabelText('Search chats'), 'Alice');

    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });

    const clearBtn = screen.getByRole('button', { name: 'Clear chat history' });
    expect(clearBtn).toHaveProp('accessibilityLabel', 'Clear chat history');
    const deleteBtn = screen.getByRole('button', { name: 'Delete chat' });
    expect(deleteBtn).toHaveProp('accessibilityLabel', 'Delete chat');

    // Every rendered Icon node (or its immediate decorative wrapper View) must carry all 4 hide props.
    const isHidden = (node: any): boolean =>
      node?.props?.accessible === false &&
      node?.props?.accessibilityElementsHidden === true &&
      node?.props?.importantForAccessibility === 'no-hide-descendants' &&
      node?.props?.['aria-hidden'] === true;

    const icons = screen.UNSAFE_getAllByType('Icon' as any);
    // search, close-circle-outline, phone-portrait-outline, ellipsis-vertical, settings-outline, chat-plus-outline, trash-bin-outline, trash-outline = 8 icons
    expect(icons.length).toBeGreaterThanOrEqual(8);
    for (const icon of icons) {
      expect(isHidden(icon) || isHidden(icon.parent)).toBe(true);
    }
  });

  it('keeps Clear and Delete confirmation modal open and busy until async handler settles and blocks double-taps', async () => {
    let resolveClear!: () => void;
    let resolveDelete!: () => void;
    const onClearChat = jest.fn(() => new Promise<void>((resolve) => { resolveClear = resolve; }));
    const onDeleteChat = jest.fn(() => new Promise<void>((resolve) => { resolveDelete = resolve; }));
    renderOverview({ chats: [makeChat({ name: 'Alice' })], onClearChat, onDeleteChat });

    const getActionModal = () =>
      screen.UNSAFE_getAllByType(Modal).find((m) => m.props.transparent === true)!;

    // Clear confirmation: double-tap in one tick calls onClearChat once and keeps modal open & busy.
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Clear chat history' }));
    });
    act(() => {
      const clearConfirm = screen.getByRole('button', { name: 'Clear' });
      fireEvent.press(clearConfirm);
      fireEvent.press(clearConfirm);
    });
    expect(onClearChat).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Remove all messages in your chat with Alice/)).toBeTruthy();
    expect(screen.getByLabelText('Clear')).toHaveProp('aria-busy', true);
    expect(screen.getByLabelText('Cancel')).toBeDisabled();

    // Backdrop / Back while clear is in-flight must NOT close the modal.
    act(() => {
      getActionModal().props.onRequestClose();
      fireEvent.press(screen.getByRole('button', { name: 'Close chat actions' }));
    });
    expect(screen.getByText(/Remove all messages in your chat with Alice/)).toBeTruthy();

    await act(async () => { resolveClear(); });
    expect(screen.queryByText(/Remove all messages in your chat with Alice/)).toBeNull();

    // Delete confirmation: same double-tap and open-while-busy protection.
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Chat options for Alice' }));
    });
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete chat' }));
    });
    act(() => {
      const deleteConfirm = screen.getByRole('button', { name: 'Delete' });
      fireEvent.press(deleteConfirm);
      fireEvent.press(deleteConfirm);
    });
    expect(onDeleteChat).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Delete your chat with Alice/)).toBeTruthy();
    expect(screen.getByLabelText('Delete')).toHaveProp('aria-busy', true);

    await act(async () => { resolveDelete(); });
    expect(screen.queryByText(/Delete your chat with Alice/)).toBeNull();
  });

  it('closes AddChatView QR scanner back to manual entry first on modal onRequestClose before dismissing the modal', async () => {
    const { onAddingChatChange } = renderOverview({ isAddingChat: true });
    const addChatModal = screen.UNSAFE_getAllByType(Modal).find((m) => m.props.presentationStyle === 'pageSheet')!;

    await act(async () => {
      fireEvent.press(screen.getByTestId('add-chat-scan-qr'));
    });
    expect(screen.getByTestId('add-chat-scan-cancel')).toBeTruthy();

    // First Android Back closes scanner back to manual entry without dismissing the modal.
    act(() => {
      addChatModal.props.onRequestClose();
    });
    expect(screen.queryByTestId('add-chat-scan-cancel')).toBeNull();
    expect(screen.getByTestId('add-chat-username')).toBeTruthy();
    expect(onAddingChatChange).not.toHaveBeenCalled();

    // Second Android Back dismisses the modal.
    act(() => {
      addChatModal.props.onRequestClose();
    });
    expect(onAddingChatChange).toHaveBeenCalledTimes(1);
    expect(onAddingChatChange).toHaveBeenCalledWith(false);
  });
});

function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => {
    const channels = [1, 3, 5]
      .map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  };
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('ChatOverview Settings pending contact request badge', () => {
  it.each([undefined, 0, -3, Number.NaN])('hides the badge and keeps plain "Settings" label when count is %s', (count) => {
    renderOverview({ deliveryRequestCount: count });
    expect(screen.queryByTestId('settings-request-badge', { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole('button', { name: 'Settings' })).toBeTruthy();
  });

  it('renders a compact 1..99+ badge hidden from AT with combined singular/plural Settings accessibilityLabel', () => {
    const onOpenSettings = jest.fn();
    const { rerender } = renderOverview({ deliveryRequestCount: 1, onOpenSettings });

    const btn1 = screen.getByRole('button', { name: 'Settings, 1 pending contact request' });
    fireEvent.press(btn1);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    const badge1 = screen.getByTestId('settings-request-badge', { includeHiddenElements: true });
    expect(badge1).toHaveProp('pointerEvents', 'none');
    expect(badge1).toHaveProp('accessible', false);
    expect(badge1).toHaveProp('accessibilityElementsHidden', true);
    expect(badge1).toHaveProp('importantForAccessibility', 'no-hide-descendants');
    expect(badge1).toHaveProp('aria-hidden', true);
    expect(badge1.props.accessibilityLiveRegion).toBeUndefined();
    const text1 = screen.getByText('1', { includeHiddenElements: true });
    expect(text1).toHaveProp('maxFontSizeMultiplier', 1.35);
    expect(StyleSheet.flatten(text1.props.style)).toMatchObject({
      writingDirection: 'ltr',
      fontVariant: ['tabular-nums'],
    });

    const cases: Array<[number, string, string]> = [
      [2, '2', 'Settings, 2 pending contact requests'],
      [99, '99', 'Settings, 99 pending contact requests'],
      [100, '99+', 'Settings, 100 pending contact requests'],
      [150, '99+', 'Settings, 150 pending contact requests'],
    ];
    for (const [count, visual, a11yName] of cases) {
      rerender(
        <ChatOverview
          chats={[makeChat()]}
          isAddingChat={false}
          onAddingChatChange={jest.fn()}
          onAddChat={jest.fn(async () => {})}
          onOpenSettings={onOpenSettings}
          onOpenProfile={jest.fn()}
          deliveryRequestCount={count}
        />,
      );
      expect(screen.getByRole('button', { name: a11yName })).toBeTruthy();
      expect(screen.getByText(visual, { includeHiddenElements: true })).toBeTruthy();
    }
  });

  it.each([
    ['dark', palettes.dark.errorDim, '#23203c'],
    ['light', palettes.light.error, '#faf8ff'],
  ] as const)('uses WCAG-safe badge colors without an opaque cutout border on BlurView in %s mode', (mode, expectedBg, headerHex) => {
    render(
      <ThemeContext.Provider value={mode}>
        <ChatOverview
          chats={[makeChat()]}
          isAddingChat={false}
          onAddingChatChange={jest.fn()}
          onAddChat={jest.fn(async () => {})}
          onOpenSettings={jest.fn()}
          onOpenProfile={jest.fn()}
          deliveryRequestCount={3}
        />
      </ThemeContext.Provider>,
    );

    const badge = screen.getByTestId('settings-request-badge', { includeHiddenElements: true });
    const badgeStyle = StyleSheet.flatten(badge.props.style);
    const badgeText = screen.getByText('3', { includeHiddenElements: true });
    const textStyle = StyleSheet.flatten(badgeText.props.style);

    expect(badgeStyle.backgroundColor).toBe(expectedBg);
    expect(textStyle.color).toBe(palettes[mode].onAction);
    expect(badgeStyle.borderWidth).toBeUndefined();
    expect(badgeStyle.borderColor).toBeUndefined();
    expect(badgeStyle.end).toBeDefined();
    expect(contrastRatio(textStyle.color, badgeStyle.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(badgeStyle.backgroundColor, headerHex)).toBeGreaterThanOrEqual(3);
  });
});
