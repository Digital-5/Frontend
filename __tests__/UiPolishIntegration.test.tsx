import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import AppShell from '../src/views/AppShell';
import * as Messenger from '../src/service/Messenger';
import { pickChatPhoto } from '../src/views/photoPicker';
import { ApiError, setRelayAccess, type AccountAccess } from '../src/service/api';
import {
  loadThemePreference,
  loadVerboseDeliveryLabels,
  saveVerboseDeliveryLabels,
} from '../src/service/config';
import { formatMessageTime } from '../src/views/messageMeta';

jest.mock('../src/components', () => ({
  Icon: 'Icon',
  IdentityChangedNotice: () => null,
  SafetyNumber: jest.requireActual('../src/components/SafetyNumber').default,
  ChatHeader: jest.requireActual('../src/components/ChatHeader').default,
}));
jest.mock('../src/service/AppStats', () => ({ getAppStats: () => ({}) }));
jest.mock('../src/service/crashLog', () => ({ loadCrashReport: async () => '' }));
jest.mock('../src/service/api', () => ({
  ...jest.requireActual('../src/service/api'),
  checkServer: async () => ({ state: 'Online', checkedAt: 1, durationMs: 1 }),
}));
jest.mock('../src/service/config', () => ({
  getApiUrl: () => 'https://example.test',
  loadApiUrl: async () => {},
  loadThemePreference: jest.fn(),
  saveThemePreference: jest.fn(),
  loadVerboseDeliveryLabels: jest.fn(),
  saveVerboseDeliveryLabels: jest.fn(),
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
  retryRegistration: jest.fn(),
  refreshAccess: jest.fn(),
  claimInvite: jest.fn(),
  register: jest.fn(),
  SignupServerChanged: class extends Error {},
  getProfile: async () => ({ displayName: '', status: '' }),
  getOwnSafetyNumber: async () => '11111 22222 33333 44444',
  compareIdentity: jest.fn(),
  confirmIdentity: jest.fn(),
  cancelIdentity: jest.fn(),
  cancelHeldTexts: jest.fn(),
  pollMessages: jest.fn(),
  replenishPreKeys: jest.fn(),
  markRead: async () => {},
  subscribe: jest.fn(),
  getMessages: jest.fn(),
  sendPhoto: jest.fn(),
  getPhotoData: jest.fn(),
  retryMessage: jest.fn(),
  sendText: jest.fn(),
  startChat: jest.fn(),
  deleteMessage: jest.fn(),
  renameContact: jest.fn(),
  loadInvitation: jest.fn(),
  getInboxProtection: jest.fn(),
  enableInboxProtection: jest.fn(),
  getDeliveryRequests: jest.fn(),
  requestDelivery: jest.fn(),
  acceptDeliveryRequest: jest.fn(),
  declineDeliveryRequest: jest.fn(),
  blockDeliveryRequest: jest.fn(),
  getDeliveryGrant: jest.fn(),
  setDeliveryGrant: jest.fn(),
}));

const verified: AccountAccess = { status: 1, mode: 'ENFORCED', canUseApp: true, canInvite: true, canClaimInvite: false };
const contact = {
  userId: 'peer',
  username: 'friend',
  name: 'Friend',
  lastMessage: '',
  updatedAt: 0,
  unread: 0,
  fingerprint: 'aaaaa bbbbb ccccc ddddd',
};
const tap = (node: ReturnType<typeof screen.getByText>) => act(async () => { fireEvent.press(node); });

function watchAppState() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  return (state: AppStateStatus) => act(async () => {
    listeners.forEach((listener) => listener(state));
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockRestricted = false;
  Object.assign(jest.requireMock('../src/service/Notifications'), {
    pushAvailable: true,
    watchPush: jest.fn().mockResolvedValue(() => {}),
    syncPushStatus: jest.fn().mockResolvedValue({ permission: 'undetermined', registered: false }),
    readNotificationPermission: jest.fn().mockResolvedValue('undetermined'),
  });
  jest.mocked(loadThemePreference).mockResolvedValue('dark');
  jest.mocked(loadVerboseDeliveryLabels).mockResolvedValue(false);
  jest.mocked(saveVerboseDeliveryLabels).mockResolvedValue(undefined);
  jest.mocked(Messenger.resumeAccountErasure).mockResolvedValue(undefined);
  jest.mocked(Messenger.getAccount).mockResolvedValue({ userId: 'me', username: 'self' });
  jest.mocked(Messenger.refreshAccess).mockResolvedValue(verified);
  jest.mocked(Messenger.getContacts).mockResolvedValue([contact]);
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
  jest.mocked(Messenger.pollMessages).mockResolvedValue(0);
  jest.mocked(Messenger.replenishPreKeys).mockResolvedValue(undefined);
  jest.mocked(Messenger.subscribe).mockReturnValue(() => {});
  jest.mocked(Messenger.loadInvitation).mockResolvedValue(null);
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(false);
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([]);
  jest.mocked(Messenger.getDeliveryGrant).mockResolvedValue(false);
  jest.mocked(Messenger.compareIdentity).mockResolvedValue({
    peer: 'peer',
    ownFingerprint: '11111 22222 33333 44444',
    fingerprint: 'aaaaa bbbbb ccccc ddddd',
    revision: 1,
    heldIds: [],
  });
});

afterEach(() => {
  setRelayAccess(true);
  jest.restoreAllMocks();
});

test('Issue #73: normal sent text hides "Sent to server" by default and shows it when Developer diagnostics toggle is enabled', async () => {
  const ts = new Date(2026, 0, 1, 14, 15).getTime();
  const time = formatMessageTime(ts);
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'm1', text: 'Compact bubble', isSent: true, timestamp: ts },
    { id: 'm2', text: 'Uncertain bubble', isSent: true, timestamp: ts, textOutcome: 'delivery uncertain' },
  ]);
  render(<AppShell />);
  await tap(await screen.findByText('Friend'));

  expect(screen.getByText('Compact bubble')).toBeTruthy();
  expect(screen.queryByText(/Sent to server/)).toBeNull();
  expect(screen.getByLabelText(`Compact bubble, ${time}, Sent to server`)).toBeTruthy();
  expect(screen.getByText(/delivery uncertain/)).toBeTruthy();

  await tap(screen.getByLabelText('Back to chats'));
  await tap(screen.getByLabelText('Settings'));
  const toggle = await screen.findByLabelText('Show verbose delivery status labels');
  await act(async () => { fireEvent(toggle, 'valueChange', true); });
  expect(saveVerboseDeliveryLabels).toHaveBeenCalledWith(true);

  await tap(screen.getByLabelText('Back'));
  await tap(screen.getByText('Friend'));
  expect(screen.getByText(/Sent to server/)).toBeTruthy();
});

test('Issue #74: optional chat hides inline verification banner and opens modal from ChatHeader shield and profile sheet', async () => {
  render(<AppShell />);
  await tap(await screen.findByText('Friend'));

  expect(screen.queryByText('Compare security codes')).toBeNull();
  await tap(screen.getByLabelText(/security code|unverified|verified/i));
  expect(await screen.findByText('Your safety number')).toBeTruthy();
  expect(screen.getByText('Friend’s safety number')).toBeTruthy();
  await tap(screen.getByText('Not now'));
  expect(screen.queryByText('Your safety number')).toBeNull();

  await tap(screen.getByLabelText('View profile for Friend'));
  await tap(screen.getByLabelText('Compare security codes'));
  expect(await screen.findByText('Your safety number')).toBeTruthy();
});

test('Audit-02/03: disconnecting while photo picker is open keeps error feedback and prevents a duplicate picker on reconnect', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const emitAppState = watchAppState();
  let resolvePick!: (value: string | null) => void;
  jest.mocked(pickChatPhoto).mockImplementationOnce(() => new Promise((resolve) => { resolvePick = resolve; }));

  render(<AppShell />);
  await tap(await screen.findByText('Friend'));
  await tap(screen.getByLabelText('Choose a photo'));
  expect(pickChatPhoto).toHaveBeenCalledTimes(1);

  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
  await emitAppState('active');
  expect(await screen.findByText('Offline · Retry')).toBeTruthy();

  // Reconnecting while the first picker is still open must NOT unlock a second picker.
  jest.mocked(Messenger.refreshAccess).mockResolvedValueOnce(verified);
  await tap(screen.getByText('Offline · Retry'));
  await tap(screen.getByLabelText('Choose a photo'));
  expect(pickChatPhoto).toHaveBeenCalledTimes(1);

  // Disconnecting again before resolving the selection must block send and still report the failure.
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
  await emitAppState('active');
  await act(async () => { resolvePick('/9j/'); });
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith('Photo', expect.stringMatching(/could not send/i));
});

test('Audit-04: failed history load renders Retry error state instead of "No messages yet" and disables Send', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(Messenger.getMessages)
    .mockRejectedValueOnce(new Error('storage error'))
    .mockResolvedValueOnce([{ id: 'm1', text: 'Recovered', isSent: false, timestamp: 1 }]);

  render(<AppShell />);
  await tap(await screen.findByText('Friend'));
  expect(await screen.findByText('Could not load chat history.')).toBeTruthy();
  expect(screen.queryByText('No messages yet')).toBeNull();
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'hello');
  expect(screen.getByLabelText('Send message').props.disabled).toBe(true);

  await tap(screen.getByLabelText('Retry'));
  expect(await screen.findByText('Recovered')).toBeTruthy();
  expect(screen.queryByText('Could not load chat history.')).toBeNull();
});

test('Audit-03: 401 access denial shows "Access denied" instead of connection trouble', async () => {
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(401, 'unauthorized'));
  render(<AppShell />);
  expect(await screen.findByText('Access denied')).toBeTruthy();
  expect(screen.queryByText('Could not check access')).toBeNull();
});

test('Audit-05/06: foreground resume rechecks OS notification permission after grant and revoke', async () => {
  const emitAppState = watchAppState();
  const notifications = jest.requireMock('../src/service/Notifications');
  notifications.syncPushStatus
    .mockResolvedValueOnce({ permission: 'blocked', registered: false })
    .mockResolvedValueOnce({ permission: 'enabled', registered: true });

  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  expect(await screen.findByText('Open settings')).toBeTruthy();

  // User grants notifications in OS settings and returns to the app.
  notifications.readNotificationPermission.mockResolvedValueOnce('enabled');
  await emitAppState('active');
  expect(await screen.findByText('Enabled on this device')).toBeTruthy();

  // User later revokes notifications in OS settings and returns to the app.
  notifications.readNotificationPermission.mockResolvedValueOnce('denied');
  await emitAppState('active');
  expect(await screen.findByText('Enable notifications')).toBeTruthy();
  expect(screen.queryByText('Enabled on this device')).toBeNull();
});

test('Audit-02/03: Add Chat Android Back is blocked mid-lookup and never navigates after dismissal', async () => {
  let resolveLookup!: (value: Messenger.Contact) => void;
  jest.mocked(Messenger.startChat).mockImplementationOnce(
    () => new Promise((resolve) => { resolveLookup = resolve; }),
  );
  render(<AppShell />);
  await tap(await screen.findByLabelText('New chat'));
  fireEvent.changeText(screen.getByTestId('add-chat-username'), 'bobby');
  act(() => { fireEvent.press(screen.getByTestId('add-chat-submit')); });
  // Trigger Android Back via hardware/modal requestClose while lookup is pending: sheet stays open.
  const modals = screen.UNSAFE_queryAllByProps({ presentationStyle: 'pageSheet' });
  expect(modals.length).toBeGreaterThan(0);
  act(() => { modals[0].props.onRequestClose(); });
  expect(screen.getByTestId('add-chat-username')).toBeTruthy();
  await act(async () => {
    resolveLookup({ userId: 'bobby-id', username: 'bobby', name: 'bobby', lastMessage: '', updatedAt: 0, unread: 0 });
  });
  expect(await screen.findByLabelText('View profile for bobby')).toBeTruthy();
});

