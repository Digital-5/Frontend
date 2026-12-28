import '../test/chatHost';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { Alert, AppState, Platform, Text, View, type AppStateStatus } from 'react-native';
import { ApiError, requireRelayAccess, setRelayAccess, type AccountAccess } from '../src/service/api';
import { loadThemePreference, loadVerboseDeliveryLabels } from '../src/service/config';
import * as Messenger from '../src/service/Messenger';
import { PhotoBubble } from '../src/components/PhotoBubble';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import AppShell from '../src/views/AppShell';
import ChatView, { deleteActionLabel } from '../src/views/ChatView';
import { pickChatPhoto } from '../src/views/photoPicker';
import { useAccountAccess } from '../src/views/useAccountAccess';
import { chatProps } from '../test/chatProps';

jest.mock('../src/components', () => ({
  Icon: 'Icon',
  IdentityChangedNotice: () => null,
  SafetyNumber: () => null,
  ChatHeader: ({ onBack }: { onBack?: () => void }) =>
    require('react').createElement('Text', { onPress: onBack }, 'Back'),
}));
jest.mock('../src/views/ChatOverview', () => ({
  __esModule: true,
  formatChatListTime: () => '',
  default: ({ chats, onChatPress }: { chats: Array<{ uuid: string }>; onChatPress: (chat: { uuid: string }) => void }) =>
    require('react').createElement('Text', { onPress: () => onChatPress(chats[0]) }, 'Open chat'),
}));
jest.mock('../src/views/SettingsView', () => () => null);
jest.mock('../src/service/config', () => ({
  getApiUrl: () => 'http://test.invalid',
  loadApiUrl: async () => {},
  loadThemePreference: jest.fn(),
  loadVerboseDeliveryLabels: jest.fn(),
  saveThemePreference: jest.fn(async () => {}),
  saveVerboseDeliveryLabels: jest.fn(async () => {}),
  POLL_INTERVAL_MS: 60000,
}));

let mockRestricted = false;
jest.mock('../src/service/LocalStore', () => ({
  read: async () => mockRestricted,
  peek: () => mockRestricted,
  write: async (_key: string, value: boolean) => { mockRestricted = value; },
}));

jest.mock('../src/service/Messenger', () => ({
  resumeAccountErasure: jest.fn(),
  getAccount: jest.fn(),
  getContacts: jest.fn(),
  getPendingUsername: jest.fn(),
  pendingPhoneMove: jest.fn(),
  retryRegistration: jest.fn(),
  refreshAccess: jest.fn(),
  claimInvite: jest.fn(),
  register: jest.fn(),
  SignupServerChanged: class extends Error {},
  getProfile: async () => ({ displayName: '', status: '' }),
  getOwnSafetyNumber: async () => '11111 22222',
  pollMessages: jest.fn(),
  replenishPreKeys: jest.fn(),
  markRead: async () => {},
  subscribe: jest.fn(),
  getMessages: jest.fn(),
  sendPhoto: jest.fn(),
  getPhotoData: jest.fn(),
  retryMessage: jest.fn(),
  sendText: jest.fn(),
  deleteMessage: jest.fn(),
  hasPendingQueue: jest.fn(),
  onQueueChange: jest.fn(),
  resetRetryBackoff: jest.fn(),
}));

const verified: AccountAccess = {
  status: 1,
  mode: 'ENFORCED',
  canUseApp: true,
  canInvite: true,
  canClaimInvite: false,
};

const timestamp = new Date(2026, 0, 1, 12, 0).getTime();
const stableOnError = jest.fn();
const originalPlatform = Platform.OS;

let emitQueueChange: (() => void) | undefined;
let queueUnsubscribe: jest.Mock;

const flattenStyle = (node: { props: { style?: unknown } }) =>
  Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));

const tap = (element: ReturnType<typeof screen.getByLabelText>) =>
  act(async () => { fireEvent.press(element); });

function watchAppState() {
  let change: ((status: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') change = listener;
    return { remove: jest.fn() };
  });
  return (next: AppStateStatus) => act(async () => {
    Object.assign(AppState, { currentState: next });
    change?.(next);
  });
}

async function openChatInAppShell() {
  render(<AppShell />);
  await tap(await screen.findByText('Open chat'));
}

beforeEach(() => {
  jest.resetAllMocks();
  mockRestricted = false;
  emitQueueChange = undefined;
  queueUnsubscribe = jest.fn();
  Object.assign(AppState, { currentState: 'active' });
  (Platform as { OS: string }).OS = originalPlatform;
  jest.mocked(loadThemePreference).mockResolvedValue('dark');
  jest.mocked(loadVerboseDeliveryLabels).mockResolvedValue(false);
  jest.mocked(Messenger.resumeAccountErasure).mockResolvedValue(undefined);
  jest.mocked(Messenger.getAccount).mockResolvedValue({ userId: 'me', username: 'self' });
  jest.mocked(Messenger.refreshAccess).mockResolvedValue(verified);
  jest.mocked(Messenger.replenishPreKeys).mockResolvedValue(undefined);
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    { userId: 'peer', name: 'Friend', updatedAt: 0, lastMessage: '', unread: 0 },
  ]);
  jest.mocked(Messenger.pollMessages).mockResolvedValue(0);
  jest.mocked(Messenger.subscribe).mockImplementation(() => () => {});
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
  jest.mocked(Messenger.sendText).mockResolvedValue(undefined);
  jest.mocked(Messenger.sendPhoto).mockResolvedValue(undefined);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue(null);
  jest.mocked(Messenger.hasPendingQueue).mockResolvedValue(false);
  jest.mocked(Messenger.onQueueChange).mockImplementation((listener) => {
    emitQueueChange = listener;
    return queueUnsubscribe;
  });
});

afterEach(() => {
  jest.useRealTimers();
  setRelayAccess(true);
  (Platform as { OS: string }).OS = originalPlatform;
  jest.restoreAllMocks();
});

describe('ChatView offline composer and queued bubbles', () => {
  test('enables text and photo sending while connectionNotice is active, while keeping failed-message retry guarded', async () => {
    const onSend = jest.fn();
    const onChoosePhoto = jest.fn(async () => {});
    const onRetry = jest.fn(async () => {});

    render(
      <ChatView
        {...chatProps}
        connectionNotice={<Text>Offline · Retry</Text>}
        messages={[
          { id: 'failed-1', text: 'Failed earlier', isSent: true, timestamp, failed: true },
        ]}
        onSend={onSend}
        onChoosePhoto={onChoosePhoto}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText('Offline · Retry')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Message'), 'Offline draft');
    const sendButton = screen.getByLabelText('Send message');
    expect(sendButton.props.disabled).toBe(false);
    await tap(sendButton);
    expect(onSend).toHaveBeenCalledWith('Offline draft');

    const photoButton = screen.getByLabelText('Choose a photo');
    expect(photoButton.props.disabled).toBe(false);
    await tap(photoButton);
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);

    // Manual retry of a previously failed message remains guarded while disconnected.
    await tap(screen.getByTestId('message-body-failed-1'));
    expect(onRetry).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Not connected', 'Reconnect before retrying this message.');
  });

  test('renders queued text in compact mode with clock icon and pendingSentBubble only, verbose mode with caption, a11y label, and Cancel sending action', async () => {
    const queuedText: Messenger.ChatMessage = {
      id: 'queued-text-1',
      text: 'Hello offline',
      isSent: true,
      timestamp,
      queued: true,
    };

    expect(deleteActionLabel(queuedText)).toBe('Cancel sending');

    const { rerender } = render(
      <ThemeContext.Provider value="dark">
        <ChatView
          {...chatProps}
          messages={[queuedText]}
          onDeleteMessage={jest.fn(async () => {})}
          verboseDeliveryLabels={false}
        />
      </ThemeContext.Provider>,
    );

    const bubble = screen.getByTestId('message-body-queued-text-1');
    expect(flattenStyle(bubble).backgroundColor).toBe(palettes.dark.pendingSentBubble);
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Waiting for connection/)).toBeNull();
    expect(bubble.props.accessibilityLabel).toContain('Waiting for connection');

    // Long-press opens message actions with "Cancel sending"
    await act(async () => { fireEvent(bubble, 'longPress'); });
    expect(screen.getByLabelText('Cancel sending')).toBeTruthy();

    // Dismiss the action sheet modal before checking verbose mode on the background bubble.
    await tap(screen.getByLabelText('Cancel'));

    // Verbose mode shows "Waiting for connection"
    rerender(
      <ThemeContext.Provider value="dark">
        <ChatView
          {...chatProps}
          messages={[queuedText]}
          onDeleteMessage={jest.fn(async () => {})}
          verboseDeliveryLabels
        />
      </ThemeContext.Provider>,
    );
    expect(screen.getByText(/Waiting for connection/)).toBeTruthy();
  });

  test('renders queuedOffline photo bubble cleanly in compact and verbose modes with Photo placeholder and Cancel sending label', async () => {
    const queuedPhoto: Messenger.ChatMessage = {
      id: 'queued-photo-1',
      text: '',
      isSent: true,
      timestamp,
      photo: { state: 'queuedOffline', transfer: 't-offline' },
    };

    expect(deleteActionLabel(queuedPhoto)).toBe('Cancel sending');

    let resolvePhoto!: (data: string | null) => void;
    const onLoad = jest.fn(() => new Promise<string | null>((resolve) => { resolvePhoto = resolve; }));

    const { rerender, unmount } = render(
      <ThemeContext.Provider value="dark">
        <View style={{ backgroundColor: palettes.dark.surface }}>
          <PhotoBubble
            message={queuedPhoto}
            peer="peer"
            onLoad={onLoad}
            onRetry={jest.fn(async () => {})}
            verboseStatus={false}
          />
        </View>
      </ThemeContext.Provider>,
    );

    // While loading, placeholder is "Photo"
    expect(screen.getByText('Photo')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByProps({ name: 'time-outline' }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Waiting for connection')).toBeNull();

    const bubble = screen.getByLabelText(/Waiting for connection/);
    expect(flattenStyle(bubble).backgroundColor).toBe(palettes.dark.pendingSentBubble);

    await act(async () => { resolvePhoto('/9j/'); });
    expect(screen.getByLabelText('Sent photo')).toBeTruthy();

    rerender(
      <ThemeContext.Provider value="dark">
        <View style={{ backgroundColor: palettes.dark.surface }}>
          <PhotoBubble
            message={queuedPhoto}
            peer="peer"
            onLoad={onLoad}
            onRetry={jest.fn(async () => {})}
            verboseStatus
          />
        </View>
      </ThemeContext.Provider>,
    );

    expect(screen.getByText('Waiting for connection')).toBeTruthy();

    // Long-pressing a queuedOffline photo in ChatView opens the action sheet with "Cancel sending"
    unmount();
    render(
      <ThemeContext.Provider value="dark">
        <ChatView
          {...chatProps}
          messages={[queuedPhoto]}
          onLoadPhoto={jest.fn(async () => '/9j/')}
          onDeleteMessage={jest.fn(async () => {})}
          verboseDeliveryLabels
        />
      </ThemeContext.Provider>,
    );
    const loadedPhoto = await screen.findByLabelText('Sent photo');
    await act(async () => { fireEvent(loadedPhoto, 'longPress'); });
    expect(screen.getByLabelText('Cancel sending')).toBeTruthy();
  });
});

describe('useAccountAccess adaptive reconnect polling and web online listener', () => {
  test('uses 4s -> 6s -> 10s -> 15s stepping when offline with hasQueued, resets on queueVersion change and AppState active', async () => {
    jest.useFakeTimers();
    const emitAppState = watchAppState();
    jest.mocked(Messenger.refreshAccess).mockRejectedValue(new ApiError(0, 'offline'));

    const { result, rerender } = renderHook(
      ({ hasQueued, queueVersion }: { hasQueued: boolean; queueVersion: number }) =>
        useAccountAccess('user-1', stableOnError, { hasQueued, queueVersion }),
      { initialProps: { hasQueued: true, queueVersion: 0 } },
    );

    // Restore local session first so failed refresh transitions to local='offline'
    await act(async () => { await result.current.restore('user-1'); });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.local).toBe('offline');
    const baseline = jest.mocked(Messenger.refreshAccess).mock.calls.length;

    // Step 1: 4000ms
    await act(async () => { jest.advanceTimersByTime(3999); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 1);

    // Step 2: 6000ms
    await act(async () => { jest.advanceTimersByTime(5999); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 1);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 2);

    // Step 3: 10000ms
    await act(async () => { jest.advanceTimersByTime(9999); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 2);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 3);

    // Step 4: 15000ms
    await act(async () => { jest.advanceTimersByTime(14999); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 3);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 4);

    // queueVersion increment resets stepping back to 4000ms
    rerender({ hasQueued: true, queueVersion: 1 });
    await act(async () => { jest.advanceTimersByTime(4000); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 5);

    // Advance into 6000ms step, then resume app -> immediate check + reset back to 4000ms
    await act(async () => { jest.advanceTimersByTime(6000); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 6);

    await emitAppState('background');
    await emitAppState('active');
    const afterResume = jest.mocked(Messenger.refreshAccess).mock.calls.length;
    expect(afterResume).toBe(baseline + 7);

    // Next timer fires at 4000ms (reset from 10000ms)
    await act(async () => { jest.advanceTimersByTime(4000); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(afterResume + 1);
  });

  test('keeps default 15s offline polling when hasQueued is false', async () => {
    jest.useFakeTimers();
    jest.mocked(Messenger.refreshAccess).mockRejectedValue(new ApiError(0, 'offline'));

    const { result } = renderHook(() => useAccountAccess('user-1', stableOnError, { hasQueued: false }));
    await act(async () => { await result.current.restore('user-1'); });
    await act(async () => { await result.current.refresh(); });
    expect(result.current.local).toBe('offline');
    const baseline = jest.mocked(Messenger.refreshAccess).mock.calls.length;

    await act(async () => { jest.advanceTimersByTime(14999); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline);

    await act(async () => { jest.advanceTimersByTime(1); });
    expect(Messenger.refreshAccess).toHaveBeenCalledTimes(baseline + 1);
  });

  test('attaches web window online listener to refresh when offline or pollNow when online, and removes it on unmount', async () => {
    const globalWithWindow = globalThis as { window?: unknown };
    const originalWindow = globalWithWindow.window;
    const listeners = new Map<string, Set<() => void>>();
    const addEventListener = jest.fn((event: string, fn: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    });
    const removeEventListener = jest.fn((event: string, fn: () => void) => {
      listeners.get(event)?.delete(fn);
    });
    const fireOnline = () => act(async () => {
      for (const fn of [...(listeners.get('online') ?? [])]) fn();
    });

    (Platform as { OS: string }).OS = 'web';
    globalWithWindow.window = { addEventListener, removeEventListener };

    try {
      jest.mocked(Messenger.refreshAccess)
        .mockResolvedValueOnce(verified)
        .mockRejectedValueOnce(new ApiError(0, 'offline'))
        .mockResolvedValueOnce(verified);

      const { result, unmount } = renderHook(() => useAccountAccess('user-1', stableOnError));
      await act(async () => {});
      expect(addEventListener).toHaveBeenCalledWith('online', expect.any(Function));

      const pollNowSpy = jest.fn();
      result.current.pollNow.current = pollNowSpy;

      // While online, window 'online' triggers pollNow without extra refreshAccess
      await fireOnline();
      expect(pollNowSpy).toHaveBeenCalledTimes(1);
      expect(Messenger.refreshAccess).toHaveBeenCalledTimes(1);

      // Go offline via refresh failure
      await act(async () => { await result.current.refresh(); });
      expect(result.current.local).toBe('offline');
      expect(Messenger.refreshAccess).toHaveBeenCalledTimes(2);

      // While offline, window 'online' immediately triggers check(false) -> refreshAccess
      await fireOnline();
      expect(Messenger.refreshAccess).toHaveBeenCalledTimes(3);
      expect(result.current.local).toBeUndefined();
      expect(result.current.access).toEqual(verified);

      unmount();
      expect(removeEventListener).toHaveBeenCalledWith('online', expect.any(Function));
      expect(listeners.get('online')?.size ?? 0).toBe(0);
    } finally {
      globalWithWindow.window = originalWindow;
    }
  });
});

describe('AppShell offline queue integration', () => {
  test('queues text and photo offline via { queueOffline: true } without requireRelayAccess or error, and flushes on reconnect', async () => {
    jest.useFakeTimers();
    jest.mocked(Messenger.refreshAccess)
      .mockRejectedValueOnce(new ApiError(0, 'offline'))
      .mockResolvedValueOnce(verified);
    jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');

    await openChatInAppShell();
    expect(screen.getByText('Offline · Retry')).toBeTruthy();
    expect(requireRelayAccess).toThrow();
    expect(Messenger.pollMessages).not.toHaveBeenCalled();

    // Send text offline
    fireEvent.changeText(screen.getByLabelText('Message'), 'Queued text');
    await tap(screen.getByLabelText('Send message'));
    expect(Messenger.sendText).toHaveBeenCalledWith('peer', 'Queued text', undefined, { queueOffline: true });

    // Send photo offline
    await tap(screen.getByLabelText('Choose a photo'));
    await tap(screen.getByLabelText('Send photo'));
    expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/', { queueOffline: true });
    expect(Alert.alert).not.toHaveBeenCalled();

    // Queue notifies AppShell that items are pending -> adaptive 4s reconnect kicks in
    jest.mocked(Messenger.hasPendingQueue).mockResolvedValue(true);
    await act(async () => { emitQueueChange?.(); });

    await act(async () => { jest.advanceTimersByTime(4000); });
    expect(screen.queryByText('Offline · Retry')).toBeNull();
    expect(Messenger.resetRetryBackoff).toHaveBeenCalled();
    expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
    expect(requireRelayAccess).not.toThrow();
  });

  test('online sendText and sendPhoto transport drops immediately transition UI to Offline · Retry', async () => {
    jest.mocked(Messenger.sendText).mockRejectedValueOnce(new ApiError(0, 'network down'));
    jest.mocked(Messenger.sendPhoto).mockRejectedValueOnce(new ApiError(503, 'relay unavailable'));
    jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');

    await openChatInAppShell();
    expect(screen.queryByText('Offline · Retry')).toBeNull();

    // Online sendText calls 3 args (no 4th arg) and transitions to Offline · Retry on transport error
    fireEvent.changeText(screen.getByLabelText('Message'), 'Online text');
    await tap(screen.getByLabelText('Send message'));
    expect(Messenger.sendText).toHaveBeenCalledWith('peer', 'Online text', undefined);
    expect(await screen.findByText('Offline · Retry')).toBeTruthy();

    // Reconnect
    await tap(screen.getByText('Offline · Retry'));
    expect(screen.queryByText('Offline · Retry')).toBeNull();

    // Online sendPhoto calls 2 args (no 3rd arg) and transitions to Offline · Retry on 503
    // PhotoPreviewModal stays open on send error (accessibilityViewIsModal hides siblings behind it).
    await tap(screen.getByLabelText('Choose a photo'));
    await tap(screen.getByLabelText('Send photo'));
    expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/');
    await tap(screen.getByLabelText('Cancel photo'));
    expect(await screen.findByText('Offline · Retry')).toBeTruthy();
  });
});
