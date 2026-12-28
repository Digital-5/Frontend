import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import AppShell from '../src/views/AppShell';
import * as Messenger from '../src/service/Messenger';
import { pickChatPhoto, PhotoAccessError } from '../src/views/photoPicker';
import { Alert, AppState, Platform, type AppStateStatus } from 'react-native';
import * as Expo from 'expo';
import * as SecureStore from 'expo-secure-store';
import { accountInactive, ApiError, requireRelayAccess, setRelayAccess, type AccountAccess } from '../src/service/api';
import { loadThemePreference } from '../src/service/config';
import { palettes } from '../src/theme/lucidColors';
import { formatMessageTime } from '../src/views/messageMeta';

jest.mock('../src/components', () => ({ Icon: 'Icon',
  IdentityChangedNotice: ({ name, fingerprint }: any) => require('react').createElement('Text', {}, `${name}: ${fingerprint}`),
  SafetyNumber: () => null,
  ChatHeader: ({ onBack }: any) =>
  require('react').createElement('Text', { onPress: onBack }, 'Back') }));
jest.mock('../src/views/ChatOverview', () => ({ __esModule: true, formatChatListTime: () => '', default: ({ chats, onChatPress }: any) =>
  require('react').createElement('Text', { onPress: () => onChatPress(chats[0]) }, 'Open chat') }));
jest.mock('../src/views/SettingsView', () => () => null);
jest.mock('../src/service/config', () => ({ loadApiUrl: async () => {}, loadThemePreference: jest.fn(), POLL_INTERVAL_MS: 60000 }));
let mockRestricted = false;
jest.mock('../src/service/LocalStore', () => ({
  read: async () => mockRestricted,
  peek: () => mockRestricted,
  write: async (_key: string, value: boolean) => { mockRestricted = value; },
}));
jest.mock('../src/service/Messenger', () => ({
  resumeAccountErasure: jest.fn(), getAccount: jest.fn(), getContacts: jest.fn(),
  getPendingUsername: jest.fn(), pendingPhoneMove: jest.fn(), retryRegistration: jest.fn(), refreshAccess: jest.fn(), claimInvite: jest.fn(),
  register: jest.fn(), SignupServerChanged: class extends Error {},
  getProfile: async () => ({ displayName: '', status: '' }), getOwnSafetyNumber: async () => '11111 22222',
  pollMessages: jest.fn(), replenishPreKeys: jest.fn(), markRead: async () => {}, subscribe: jest.fn(),
  getMessages: jest.fn(), sendPhoto: jest.fn(), getPhotoData: jest.fn(), retryMessage: jest.fn(), sendText: jest.fn(),
}));

const verified: AccountAccess = { status: 1, mode: 'ENFORCED', canUseApp: true, canInvite: true, canClaimInvite: false };
const suspended: AccountAccess = { ...verified, status: 3, canUseApp: false, canInvite: false };
let notify: () => void;
const choose = () => screen.getByLabelText('Choose a photo');
const tap = (element: ReturnType<typeof choose>) => act(async () => { fireEvent.press(element); });
async function openChat() {
  render(<AppShell />);
  await tap(await screen.findByText('Open chat'));
}
beforeEach(() => {
  jest.resetAllMocks();
  mockRestricted = false;
  jest.mocked(loadThemePreference).mockResolvedValue('dark');
  jest.mocked(Messenger.resumeAccountErasure).mockResolvedValue(undefined);
  jest.mocked(Messenger.getAccount).mockResolvedValue({ userId: 'me', username: 'self' });
  jest.mocked(Messenger.refreshAccess).mockResolvedValue(verified);
  jest.mocked(Messenger.replenishPreKeys).mockResolvedValue(undefined);
  jest.mocked(Messenger.getContacts).mockResolvedValue([{ userId: 'peer', name: 'Friend', updatedAt: 0, lastMessage: '', unread: 0 }]);
  jest.mocked(Messenger.pollMessages).mockResolvedValue(0);
  jest.mocked(Messenger.subscribe).mockImplementation(listener => { notify = listener; return () => {}; });
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
});
afterEach(() => {
  jest.useRealTimers();
  setRelayAccess(true);
  jest.restoreAllMocks();
});

function foregroundEvent() {
  let change!: (status: AppStateStatus) => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') change = listener;
    return { remove: jest.fn() };
  });
  return () => act(async () => change('active'));
}

test('signup stays hidden on protection failure even if screen security is off', async () => {
  jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue('false');
  const setProtectedAsync = jest.fn().mockRejectedValueOnce(new Error('private detail')).mockResolvedValue(undefined);
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  jest.mocked(Messenger.getAccount).mockResolvedValue(null);
  render(<AppShell />);
  const retry = await screen.findByText('Retry screen security');
  expect(screen.queryByLabelText('Invite code')).toBeNull();
  expect(screen.queryByText(/private detail/)).toBeNull();
  await tap(retry);
  expect(screen.getByLabelText('Invite code')).toBeTruthy();
  expect(setProtectedAsync.mock.calls).toEqual([[true], [true]]);
});

test('a pending signup can retry after a restart and must pass access before polling', async () => {
  jest.mocked(Messenger.getAccount).mockResolvedValueOnce(null);
  jest.mocked(Messenger.getPendingUsername).mockResolvedValueOnce('reader');
  jest.mocked(Messenger.retryRegistration).mockResolvedValueOnce({ userId: 'self', username: 'reader' });
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
  render(<AppShell />);
  await tap(await screen.findByText('Retry signup'));
  expect(Messenger.retryRegistration).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Could not check access')).toBeTruthy();
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
  expect(Messenger.replenishPreKeys).not.toHaveBeenCalled();
  await tap(screen.getByText('Check again'));
  expect(screen.getByText('Open chat')).toBeTruthy();
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
});

test.each(['Username', 'Invite code'])('editing the signup %s dismisses the previous rejection', async (field) => {
  jest.mocked(Messenger.getAccount).mockResolvedValue(null);
  jest.mocked(Messenger.register).mockRejectedValue(new ApiError(409, 'conflict'));
  const taken = 'That username is taken. Choose another one.';
  render(<AppShell />);
  fireEvent.changeText(await screen.findByLabelText('Username'), 'reader');
  fireEvent.changeText(screen.getByLabelText('Invite code'), 'A'.repeat(43));
  await tap(screen.getByText('Create account'));
  expect(screen.getByText(taken)).toBeVisible();
  fireEvent.changeText(screen.getByLabelText(field), field === 'Username' ? 'writer' : 'B'.repeat(43));
  expect(screen.queryByText(taken)).toBeNull();
  await tap(screen.getByText('Create account'));
  expect(screen.getByText(taken)).toBeVisible();
});

test('activation replaces a stale invite rejection but keeps an offline error on edit', async () => {
  jest.mocked(Messenger.refreshAccess).mockResolvedValue({ ...suspended, status: 0, canClaimInvite: true });
  const first = 'A'.repeat(43);
  const second = 'B'.repeat(43);
  const invalid = 'This code is invalid or has expired. Ask for a new one.';
  const offline = 'Could not confirm account access. Check your connection and try again.';
  jest.mocked(Messenger.claimInvite)
    .mockRejectedValueOnce(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }))
    .mockRejectedValueOnce(new ApiError(0, 'offline'));
  render(<AppShell />);
  fireEvent.changeText(await screen.findByLabelText('Invite code'), first);
  await tap(screen.getByText('Activate account'));
  expect(screen.getByText(invalid)).toBeVisible();
  const getStringAsync = jest.fn<Promise<string>, []>().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  Object.assign(jest.requireMock('expo-clipboard'), { getStringAsync });
  await tap(screen.getByText('Paste'));
  expect(screen.getByText(invalid)).toBeVisible();
  await tap(screen.getByText('Paste'));
  expect(screen.queryByText(invalid)).toBeNull();
  fireEvent.changeText(screen.getByLabelText('Invite code'), first);
  expect(screen.queryByText(invalid)).toBeNull();
  await tap(screen.getByText('Activate account'));
  expect(screen.getByText(offline)).toBeVisible();
  fireEvent.changeText(screen.getByLabelText('Invite code'), second);
  expect(screen.getByText(offline)).toBeVisible();
});

test('a queued input edit prevents a late activation rejection from appearing', async () => {
  jest.mocked(Messenger.refreshAccess).mockResolvedValue({ ...suspended, status: 0, canClaimInvite: true });
  let reject!: (error: ApiError) => void;
  jest.mocked(Messenger.claimInvite).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  render(<AppShell />);
  const input = await screen.findByLabelText('Invite code');
  fireEvent.changeText(input, 'A'.repeat(43));
  const edit = screen.getByLabelText('Invite code').props.onChangeText;
  await tap(screen.getByText('Activate account'));
  // Simulate a native edit already queued when submission disabled the field.
  act(() => edit('B'.repeat(43)));
  await act(async () => reject(new ApiError(400, 'invalid', { code: 'INVITE_INVALID' })));
  expect(screen.getByLabelText('Invite code')).toHaveDisplayValue('B'.repeat(43));
  expect(screen.queryByText('This code is invalid or has expired. Ask for a new one.')).toBeNull();
});

test('activation submits the latest queued edit even before the field rerenders', async () => {
  jest.mocked(Messenger.refreshAccess).mockResolvedValue({ ...suspended, status: 0, canClaimInvite: true });
  jest.mocked(Messenger.claimInvite).mockResolvedValue(verified);
  render(<AppShell />);
  fireEvent.changeText(await screen.findByLabelText('Invite code'), 'A'.repeat(43));
  act(() => {
    fireEvent.changeText(screen.getByLabelText('Invite code'), 'B'.repeat(43));
    fireEvent.press(screen.getByText('Activate account'));
  });
  await screen.findByText('Open chat');
  expect(Messenger.claimInvite).toHaveBeenCalledWith('B'.repeat(43));
});

test('grace can be dismissed, but expiry requires activating the same account before polling resumes', async () => {
  const foreground = foregroundEvent();
  jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue('false');
  const setProtectedAsync = jest.fn(async (_enabled: boolean) => {});
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  const grace: AccountAccess = { status: 0, mode: 'GRACE', canUseApp: true, canClaimInvite: true, canInvite: false };
  jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(grace)
    .mockResolvedValueOnce({ ...grace, mode: 'ENFORCED', canUseApp: false });
  const code = 'Z'.repeat(43);
  jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(new ApiError(400, code, { code: 'INVITE_INVALID' }))
    .mockResolvedValueOnce(verified);
  render(<AppShell />);
  await tap(await screen.findByText('Continue'));
  expect(screen.getByText('Open chat')).toBeTruthy();
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
  await foreground();
  expect(screen.getByText('Signed in as @self')).toBeTruthy();
  expect(setProtectedAsync).toHaveBeenLastCalledWith(true);
  expect(screen.queryByText('Continue')).toBeNull();
  jest.mocked(Messenger.pollMessages).mockClear();
  fireEvent.changeText(screen.getByLabelText('Invite code'), code);
  await tap(screen.getByText('Activate account'));
  expect(screen.getByText('This code is invalid or has expired. Ask for a new one.')).toBeTruthy();
  expect(screen.queryByText(code)).toBeNull();
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
  await tap(screen.getByText('Activate account'));
  expect(Messenger.claimInvite).toHaveBeenLastCalledWith(code);
  expect(screen.getByText('Open chat')).toBeTruthy();
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
});

test('a denial supersedes an older foreground check and suspension does not erase the phone', async () => {
  const foreground = foregroundEvent();
  render(<AppShell />);
  await screen.findByText('Open chat');
  let finish!: (access: AccountAccess) => void;
  jest.mocked(Messenger.refreshAccess).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce(suspended);
  await foreground();
  await act(async () => { accountInactive(); });
  await act(async () => finish(verified));
  expect(screen.getByText('Account suspended')).toBeTruthy();
  expect(screen.queryByText('Open chat')).toBeNull();
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
  expect(Messenger.replenishPreKeys).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();
  await tap(screen.getByText('Check again'));
  expect(screen.getByText('Open chat')).toBeTruthy();
  expect(Messenger.replenishPreKeys).toHaveBeenCalledTimes(2);
});

test.each([
  ['suspension', suspended],
  ['deletion', { ...suspended, status: 2 } as AccountAccess],
  ['unauthorized', new ApiError(401, 'unauthorized')],
  ['forbidden', new ApiError(403, 'forbidden')],
] as const)('a known %s cannot be bypassed by losing connection or restarting', async (_, decision) => {
  const foreground = foregroundEvent();
  const access = jest.mocked(Messenger.refreshAccess);
  if (decision instanceof ApiError) access.mockRejectedValueOnce(decision);
  else access.mockResolvedValueOnce(decision);
  access.mockRejectedValueOnce(new ApiError(0, 'offline')).mockRejectedValueOnce(new ApiError(0, 'offline'));
  render(<AppShell />);
  await screen.findByText('Check again');
  await foreground();
  expect(screen.queryByText('Open chat')).toBeNull();
  screen.unmount();
  render(<AppShell />);
  await screen.findByText('Check again');
  expect(screen.queryByText('Open chat')).toBeNull();
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
  expect(requireRelayAccess).toThrow();
  await tap(screen.getByText('Check again'));
  expect(screen.getByText('Open chat')).toBeTruthy();
  expect(requireRelayAccess).not.toThrow();
});

test('a relay denial immediately closes local history even if the follow-up check times out', async () => {
  await openChat();
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'timeout'));
  await act(async () => { accountInactive(); });
  expect(screen.getByText('Could not check access')).toBeTruthy();
  expect(screen.queryByText('Back')).toBeNull();
  expect(requireRelayAccess).toThrow();
});

test('a failed poll pauses the relay; retry must recheck access before polling again', async () => {
  jest.mocked(Messenger.pollMessages).mockRejectedValueOnce(new ApiError(0, 'offline'));
  jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(verified).mockResolvedValueOnce(suspended);
  await openChat();
  expect(requireRelayAccess).toThrow();
  await tap(screen.getByText('Offline · Retry'));
  expect(screen.getByText('Account suspended')).toBeTruthy();
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
  expect(requireRelayAccess).toThrow();
});

test('startup does not read chats or poll while account cleanup is incomplete', async () => {
  jest.mocked(Messenger.resumeAccountErasure).mockRejectedValueOnce(new Error('storage unavailable'));
  render(<AppShell />);
  const retry = await screen.findByText('Retry cleanup');
  expect(Messenger.getAccount).not.toHaveBeenCalled();
  expect(Messenger.getContacts).not.toHaveBeenCalled();
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
  jest.mocked(Messenger.getAccount).mockResolvedValue(null);
  await tap(retry);
  expect(Messenger.resumeAccountErasure).toHaveBeenCalledTimes(2);
  expect(Messenger.getAccount).toHaveBeenCalledTimes(1);
  expect(Messenger.getContacts).not.toHaveBeenCalled();
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
});

test('web startup keeps signed-out settings accessible without trying native key storage', async () => {
  const original = Platform.OS;
  Platform.OS = 'web';
  try {
    render(<AppShell />);
    expect(await screen.findByLabelText('Settings')).toBeTruthy();
    expect(screen.getByText(/use the mobile app/i)).toBeTruthy();
    expect(screen.getByPlaceholderText('Username')).toBeDisabled();
    expect(screen.queryByText(/move from my old phone/i)).toBeNull();
    expect(Messenger.resumeAccountErasure).not.toHaveBeenCalled();
    expect(Messenger.getAccount).not.toHaveBeenCalled();
  } finally {
    Platform.OS = original;
  }
});

test('gallery sends the compressed JPEG once to the open peer after preview confirmation, without the text draft', async () => {
  jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');
  await openChat();
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'not a caption');
  await tap(choose());
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Selected photo preview').props.source.uri).toBe('data:image/jpeg;base64,/9j/');
  await tap(screen.getByLabelText('Send photo'));
  expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/');
  expect(Messenger.sendText).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('not a caption')).toBeTruthy();
});

test('cancelling photo preview discards selection without sending or clearing draft or reply', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'm1', text: 'Quote me', isSent: false, timestamp: 1 }]);
  jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');
  await openChat();
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'keep draft');
  await act(async () => { fireEvent(screen.getByText('Quote me'), 'longPress'); });
  await tap(screen.getByText('Reply'));
  expect(screen.getByText('Replying to Friend')).toBeTruthy();

  await tap(choose());
  fireEvent.changeText(screen.getByLabelText('Photo caption'), 'discarded caption');
  await tap(screen.getByLabelText('Cancel photo'));
  expect(screen.queryByLabelText('Selected photo preview')).toBeNull();
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('keep draft')).toBeTruthy();
  expect(screen.getByText('Replying to Friend')).toBeTruthy();
});

test('sending a photo with a caption passes the trimmed caption to Messenger.sendPhoto', async () => {
  jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');
  await openChat();
  await tap(choose());
  fireEvent.changeText(screen.getByLabelText('Photo caption'), '  Sunset over ridge  ');
  await tap(screen.getByLabelText('Send photo'));
  expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/', 'Sunset over ridge');
  expect(screen.queryByLabelText('Selected photo preview')).toBeNull();
});

test('cancellation is silent; denial and failure give actionable feedback without native details', async () => {
  jest.mocked(pickChatPhoto).mockResolvedValueOnce(null).mockRejectedValueOnce(new PhotoAccessError())
    .mockRejectedValueOnce(new Error('private/path.jpg'));
  await openChat();
  await tap(choose());
  expect(Alert.alert).not.toHaveBeenCalled();
  await tap(choose());
  expect(JSON.stringify(jest.mocked(Alert.alert).mock.calls)).toMatch(/access.*denied/i);
  await tap(choose());
  expect(Alert.alert).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(jest.mocked(Alert.alert).mock.calls)).not.toContain('private/path.jpg');
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
});

test('leaving while the picker is open discards a late selection, even after reopening the peer', async () => {
  let finish!: (_data: string) => void;
  jest.mocked(pickChatPhoto).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await openChat();
  fireEvent.press(choose());
  expect(choose().props.disabled).toBe(true);
  await tap(screen.getByText('Back'));
  await tap(await screen.findByText('Open chat'));
  await act(async () => finish('old selection'));
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
});
type State = NonNullable<Messenger.ChatMessage['photo']>['state'];
const message = (state: State, isSent = true): Messenger.ChatMessage => ({
  id: 'logical-id', text: 'private descriptor never shown', isSent, timestamp: 1, photo: { state, transfer: 'transfer-id' },
});

const time = formatMessageTime(1);
const icon = (name: string) => screen.UNSAFE_queryAllByProps({ name }).length > 0;
const oldLabels = ['Uploading', 'Queued', 'Delivered', 'Not sent', 'Delivery unconfirmed', 'Transfer stopped'];

test('cold start opens local text and photos before access resolves; a timeout keeps the draft until reconnect', async () => {
  let timeout!: (error: Error) => void;
  jest.mocked(Messenger.refreshAccess).mockReturnValueOnce(new Promise((_resolve, reject) => { timeout = reject; }));
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    message('delivered', false), { id: 'local', isSent: false, timestamp: 1, text: 'Saved text' },
  ]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue('/9j/');
  await openChat();
  expect(screen.getByText('Connecting…')).toBeTruthy();
  expect(screen.getByText('Saved text')).toBeTruthy();
  expect(screen.getByLabelText('Received photo').props.source.uri).toBe('data:image/jpeg;base64,/9j/');
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'draft');
  await act(async () => timeout(new ApiError(0, 'timeout')));
  expect(screen.getByText('Saved text')).toBeTruthy();
  expect(screen.getByLabelText('Received photo')).toBeTruthy();
  jest.mocked(Messenger.sendText).mockResolvedValue(undefined);
  jest.mocked(Messenger.sendPhoto).mockResolvedValue(undefined);
  jest.mocked(pickChatPhoto).mockResolvedValueOnce('/9j/');
  await tap(screen.getByLabelText('Send message'));
  await tap(choose());
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  await tap(screen.getByLabelText('Send photo'));
  expect(Messenger.sendText).toHaveBeenCalledWith('peer', 'draft', undefined, { queueOffline: true });
  expect(pickChatPhoto).toHaveBeenCalledTimes(1);
  expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/', { queueOffline: true });
  expect(Messenger.pollMessages).not.toHaveBeenCalled();
  expect(Messenger.replenishPreKeys).not.toHaveBeenCalled();
  expect(requireRelayAccess).toThrow();
  await tap(screen.getByText('Offline · Retry'));
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(1);
  expect(Messenger.replenishPreKeys).toHaveBeenCalledTimes(1);
  expect(requireRelayAccess).not.toThrow();
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'online');
  await tap(screen.getByLabelText('Send message'));
  expect(Messenger.sendText).toHaveBeenCalledWith('peer', 'online', undefined);
});

test('foreground outage preserves the open chat, local updates and draft through automatic recovery', async () => {
  jest.useFakeTimers();
  const foreground = foregroundEvent();
  await openChat();
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'unfinished');
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(503, 'unavailable'));
  await foreground();
  expect(screen.getByText('Offline · Retry')).toBeTruthy();
  expect(requireRelayAccess).toThrow();
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'local', isSent: false, timestamp: 1, text: 'Saved' }]);
  await act(async () => notify());
  expect(screen.getByText('Saved')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(15000); });
  expect(screen.queryByText('Offline · Retry')).toBeNull();
  expect(screen.getByDisplayValue('unfinished')).toBeTruthy();
  expect(Messenger.pollMessages).toHaveBeenCalledTimes(2);
  expect(requireRelayAccess).not.toThrow();
});

test.each(['light', 'dark'] as const)('photo bubbles use the chat bubble colors in %s mode', async mode => {
  jest.mocked(loadThemePreference).mockResolvedValue(mode);
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    message('failed'), { ...message('waiting', false), id: 'incoming' },
  ]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue(null);
  await openChat();
  const colors = palettes[mode];
  const incoming = screen.getByText('Waiting for photo');
  expect(incoming.props.style).toMatchObject({ color: colors.onReceivedBubble });
  expect(incoming.parent?.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ backgroundColor: colors.receivedBubble })]));
  // A failed photo is greyed out like a failed text.
  const outgoing = screen.getByText('(not sent – tap to retry)');
  expect(outgoing.props.style).toMatchObject({ color: colors.onAction });
  expect(outgoing.parent?.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ backgroundColor: colors.outline })]));
});

test.each([
  ['uploading', 'sending', 'time-outline', ''], ['queued', 'Sent to server', 'checkmark', ''],
  ['waiting', 'Sent to server', 'checkmark', ''],
  ['delivered', 'Saved on recipient’s device', 'checkmark-done', ''],
  ['failed', 'failed', 'alert-circle', '(not sent – tap to retry)'],
  ['expired', 'Delivery unconfirmed', 'alert-circle', '(delivery unconfirmed – tap to retry)'],
  ['cancelled', 'Transfer stopped', 'alert-circle', '(not sent)'],
] as const)('a sent %s photo shows the time and the %s icon like a text', async (state, status, iconName, hint) => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([message(state)]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue('/9j/');
  await openChat();
  expect(screen.queryByText('private descriptor never shown')).toBeNull();
  for (const label of oldLabels) expect(screen.queryByText(label)).toBeNull();
  expect(screen.getByText(time)).toBeTruthy();
  expect(icon(iconName)).toBe(true);
  expect(screen.getByLabelText(`Sent photo, ${time}, ${status}`)).toBeTruthy();
  expect(screen.getByLabelText('Sent photo').props.source.uri).toBe('data:image/jpeg;base64,/9j/');
  expect(Messenger.getPhotoData).toHaveBeenCalledWith('peer', 'logical-id');
  if (hint) expect(screen.getByText(hint)).toBeTruthy();
  if (hint.includes('retry')) {
    await tap(screen.getByText(hint));
    expect(Messenger.retryMessage).toHaveBeenCalledWith('peer', 'logical-id');
  } else expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
});

test('an open recipient chat updates from waiting to image, showing only the time', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValueOnce([message('waiting', false)])
    .mockResolvedValue([message('delivered', false)]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValueOnce(null).mockResolvedValue('/9j/');
  await openChat();
  expect(screen.getByText('Waiting for photo')).toBeTruthy();
  await act(async () => notify());
  expect(screen.getByLabelText('Received photo').props.source.uri).toBe('data:image/jpeg;base64,/9j/');
  expect(screen.queryByText('Waiting for photo')).toBeNull();
  for (const label of oldLabels) expect(screen.queryByText(label)).toBeNull();
  expect(screen.getByLabelText(`Received photo, ${time}, Saved on this device`)).toBeTruthy();
  expect(icon('checkmark')).toBe(false);
  expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
});

test('stale subscription snapshots cannot roll a delivered message back to queued', async () => {
  let finish!: (_items: Messenger.ChatMessage[]) => void;
  jest.mocked(Messenger.getMessages).mockResolvedValueOnce([message('uploading')])
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue([message('delivered')]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue(null);
  await openChat();
  await act(async () => { notify(); notify(); });
  await act(async () => finish([message('queued')]));
  expect(icon('checkmark-done')).toBe(true);
  expect(icon('time-outline')).toBe(false);
  expect(screen.getByLabelText(`Sent photo, ${time}, Saved on recipient’s device`)).toBeTruthy();
  expect(screen.queryByLabelText(`Sent photo, ${time}, Sent to server`)).toBeNull();
});

test('web also reports send errors (React Native Web Alert is a no-op)', async () => {
  const original = Platform.OS;
  const alert = jest.fn();
  await openChat();
  Platform.OS = 'web';
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { alert } });
  try {
    jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');
    jest.mocked(Messenger.sendPhoto).mockRejectedValue(new Error('private/path.jpg'));
    await tap(choose());
    await tap(screen.getByLabelText('Send photo'));
    expect(alert).toHaveBeenCalledWith(expect.stringMatching(/could not send/i));
    expect(alert.mock.calls.flat().join(' ')).not.toContain('private/path.jpg');
    expect(screen.getByLabelText('Selected photo preview')).toBeTruthy();
  } finally {
    Platform.OS = original;
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('the safety notice and stopped photo render as distinct rows; the old photo has no retry action', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([message('cancelled'), {
    id: 'notice', text: '', timestamp: 2, isSent: false, kind: 'identity-changed', fingerprint: 'new safety number',
  }]);
  jest.mocked(Messenger.getPhotoData).mockResolvedValue(null);
  await openChat();
  expect(screen.getByText('Friend: new safety number')).toBeTruthy();
  expect(screen.getByText('(not sent)')).toBeTruthy();
  expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
});

test('reopening a held draft restores the composer without offering send or retry', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'held', text: 'held draft', isSent: true, timestamp: 1, held: true }]);
  await openChat();
  expect(screen.getByDisplayValue('held draft')).toBeTruthy();
  expect(screen.getByLabelText(`held draft, ${time}, Not sent — awaiting verification`)).toBeTruthy();
  expect(icon('checkmark')).toBe(false);
  expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
  await tap(screen.getByLabelText('Send message'));
  expect(Messenger.sendText).not.toHaveBeenCalled();
});

test('a full inbox shows a specific manual retry action', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'waiting', text: 'later', isSent: true, timestamp: 1,
    failed: true, failureReason: 'inboxFull' }]);
  jest.mocked(Messenger.retryMessage).mockResolvedValue(undefined);
  await openChat();
  expect(screen.getByText(/inbox full.*tap to retry later/i)).toBeTruthy();
  await tap(screen.getByLabelText(`later, ${time}, Inbox full, retry later`));
  expect(Messenger.retryMessage).toHaveBeenCalledWith('peer', 'waiting');
});

test.each([
  [{ cancelled: true }, 'Not sent — cancelled'],
  [{ textOutcome: 'delivery uncertain' }, 'delivery uncertain'], [{ textOutcome: 'not sent' }, 'not sent'],
] as const)('an unsent or unconfirmed text never gets a checkmark or ordinary retry: %j', async (flags, label) => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'draft', text: 'hello', isSent: true, timestamp: 1, ...flags }]);
  await openChat();
  expect(screen.getByLabelText(`hello, ${time}, ${label}`)).toBeTruthy();
  expect(icon('checkmark')).toBe(false);
  expect(screen.queryByHintText('Double tap to retry sending')).toBeNull();
  expect(Messenger.retryMessage).not.toHaveBeenCalled();
});

test('a sent text bubble draws its time once; the space reserved for it has no glyphs', async () => {
  const timestamp = new Date(2026, 0, 1, 12, 34).getTime();
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'text', text: 'Hi', isSent: true, timestamp }]);
  await openChat();
  // Android paints `color: 'transparent'` spans in the parent color, so any glyph in the spacer shows up.
  expect(screen.getAllByText('12:34')).toHaveLength(1);
  const spacer = screen.getByLabelText('Hi, 12:34, Sent to server').findByProps({ importantForAccessibility: 'no' });
  expect(spacer.props.children).toMatch(/^\s+$/);
});

test('sending a photo clears any active replyingTo preview bar', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([{ id: 'm1', text: 'Quote me', isSent: false, timestamp: 1 }]);
  jest.mocked(pickChatPhoto).mockResolvedValue('/9j/');
  await openChat();

  await act(async () => { fireEvent(screen.getByText('Quote me'), 'longPress'); });
  await tap(screen.getByText('Reply'));
  expect(screen.getByText('Replying to Friend')).toBeTruthy();

  await tap(choose());
  expect(screen.getByText('Replying to Friend', { includeHiddenElements: true })).toBeTruthy();
  await tap(screen.getByLabelText('Send photo'));
  expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/');
  expect(screen.queryByText('Replying to Friend')).toBeNull();
});
