import '../test/chatHost';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, BackHandler, Keyboard, type AppStateStatus } from 'react-native';
import * as Expo from 'expo';
import * as Messenger from '../src/service/Messenger';
import { pickChatPhoto } from '../src/views/photoPicker';
import { ApiError, setRelayAccess, type AccountAccess } from '../src/service/api';
import {
  loadThemePreference,
  loadVerboseDeliveryLabels,
  saveThemePreference,
  saveVerboseDeliveryLabels,
} from '../src/service/config';
import { LucidTypeScale } from '../src/theme/lucidFonts';
import { formatMessageTime } from '../src/views/messageMeta';

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.dontMock('../src/views/ProfileView');
jest.dontMock('../src/views/TransferReceiveView');
const AppShell = (require('../src/views/AppShell') as typeof import('../src/views/AppShell')).default;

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
  pendingPhoneMove: jest.fn(),
  claimInvite: jest.fn(),
  register: jest.fn(),
  SignupServerChanged: class extends Error {},
  getProfile: async () => ({ displayName: '', status: '' }),
  getOwnSafetyNumber: jest.fn(async () => '11111 22222 33333 44444'),
  compareIdentity: jest.fn(),
  confirmIdentity: jest.fn(),
  cancelIdentity: jest.fn(),
  clearIdentityVerification: jest.fn(),
  verifySafetyNumberQr: jest.fn(),
  cancelHeldTexts: jest.fn(),
  pollMessages: jest.fn(),
  replenishPreKeys: jest.fn(),
  markRead: jest.fn(),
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
  getBlockedContacts: jest.fn(),
  unblockContact: jest.fn(),
  getDeliveryGrant: jest.fn(),
  setDeliveryGrant: jest.fn(),
  startReceivingTransfer: jest.fn(),
  completeReceivingTransfer: jest.fn(),
  cancelReceivingTransfer: jest.fn(),
  parseTransferQr: jest.fn(),
  describeTransferKey: jest.fn(),
  approveTransfer: jest.fn(),
  cancelTransfer: jest.fn(),
  transferState: jest.fn(),
  forgetMovedAccount: jest.fn(),
  UnreadableEnvelopes: class extends Error {},
}));

const verified: AccountAccess = { status: 1, mode: 'ENFORCED', canUseApp: true, canInvite: true, canClaimInvite: false };
const SAMPLE_SAFETY_NUMBER =
  '01234 56789 12345 67890 23456 78901 34567 89012 45678 90123 56789 01234';
const SAMPLE_QR_PAYLOAD =
  `D5:sn:1:${'A'.repeat(43)}:${'B'.repeat(43)}`;
const contact = {
  userId: 'peer',
  username: 'friend',
  name: 'Friend',
  lastMessage: '',
  updatedAt: 0,
  unread: 0,
  fingerprint: 'aaaaa bbbbb ccccc ddddd',
  safetyNumber: SAMPLE_SAFETY_NUMBER,
  safetyNumberQr: SAMPLE_QR_PAYLOAD,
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
  jest.mocked(saveThemePreference).mockResolvedValue(undefined);
  jest.mocked(loadVerboseDeliveryLabels).mockResolvedValue(false);
  jest.mocked(saveVerboseDeliveryLabels).mockResolvedValue(undefined);
  jest.mocked(Messenger.resumeAccountErasure).mockResolvedValue(undefined);
  jest.mocked(Messenger.getAccount).mockResolvedValue({ userId: 'me', username: 'self' });
  jest.mocked(Messenger.refreshAccess).mockResolvedValue(verified);
  jest.mocked(Messenger.getContacts).mockResolvedValue([contact]);
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
  jest.mocked(Messenger.pollMessages).mockResolvedValue(0);
  jest.mocked(Messenger.replenishPreKeys).mockResolvedValue(undefined);
  jest.mocked(Messenger.markRead).mockResolvedValue(undefined);
  jest.mocked(Messenger.subscribe).mockReturnValue(() => {});
  jest.mocked(Messenger.loadInvitation).mockResolvedValue(null);
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(false);
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([]);
  jest.mocked(Messenger.getBlockedContacts).mockResolvedValue([]);
  jest.mocked(Messenger.unblockContact).mockResolvedValue(undefined);
  jest.mocked(Messenger.getDeliveryGrant).mockResolvedValue(false);
  jest.mocked(Messenger.compareIdentity).mockResolvedValue({
    peer: 'peer',
    fingerprint: 'aaaaa bbbbb ccccc ddddd',
    safetyNumber: SAMPLE_SAFETY_NUMBER,
    qrPayload: SAMPLE_QR_PAYLOAD,
    revision: 1,
    heldIds: [],
  });
  jest.mocked(Messenger.verifySafetyNumberQr).mockResolvedValue('match');
  jest.mocked(Messenger.clearIdentityVerification).mockResolvedValue(undefined);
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

test('Issue #74: optional chat hides inline verification banner, uses one compact disclosure row in Contact Info to open the single Safety Number modal, and removes safety number from My Profile', async () => {
  render(<AppShell />);

  // My Profile must not load or display any standalone own safety number card.
  await tap(await screen.findByLabelText('My profile'));
  expect(screen.queryByText(/your safety number/i)).toBeNull();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  expect(Messenger.getOwnSafetyNumber).not.toHaveBeenCalled();
  await tap(screen.getByLabelText('Back'));

  await tap(await screen.findByText('Friend'));

  expect(screen.queryByText('Verify safety number')).toBeNull();
  await tap(screen.getByLabelText(/safety number|unverified|verified/i));
  expect(await screen.findByText('Safety number with Friend')).toBeTruthy();
  expect(screen.getAllByTestId('safety-number-card')).toHaveLength(1);
  expect(screen.getByRole('image', { name: 'Safety number QR code for Friend' })).toBeTruthy();
  expect(screen.queryByText('Your safety number')).toBeNull();
  expect(screen.getByRole('button', { name: 'Mark as verified' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Numbers don’t match' })).toBeNull();
  await tap(screen.getByText('Close'));
  expect(screen.queryByText('Safety number with Friend')).toBeNull();

  // Contact Info renders ONE compact disclosure row (no duplicate QR / 12x5 digit grid) that opens the single Verify safety number modal.
  await tap(screen.getByLabelText('View profile for Friend'));
  expect(screen.getByText('Privacy and security')).toBeTruthy();
  expect(screen.getByText('Not verified yet')).toBeTruthy();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  expect(screen.queryByRole('image', { name: 'Safety number QR code for Friend' })).toBeNull();
  await tap(screen.getByLabelText('Verify safety number'));
  expect(await screen.findByText('Safety number with Friend')).toBeTruthy();
  expect(screen.getByRole('image', { name: 'Safety number QR code for Friend' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark as verified' })).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Mark as verified' }));
  expect(Messenger.confirmIdentity).toHaveBeenCalledTimes(1);
});

test('verified contact shows Verified status in Contact Info disclosure row and supports explicit Clear verification through AppShell', async () => {
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    { ...contact, verifiedFingerprint: contact.fingerprint, trustRequired: false },
  ]);
  render(<AppShell />);
  await tap(await screen.findByText('Friend'));

  await tap(screen.getByLabelText('View profile for Friend'));
  expect(screen.getByText('Verified')).toBeTruthy();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  expect(screen.queryByRole('image', { name: 'Safety number QR code for Friend' })).toBeNull();

  await tap(screen.getByLabelText('Verify safety number'));
  expect(await screen.findByRole('image', { name: 'Safety number QR code for Friend' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Clear verification' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Numbers don’t match' })).toBeNull();
  await tap(screen.getByRole('button', { name: 'Clear verification' }));
  expect(Messenger.clearIdentityVerification).toHaveBeenCalledTimes(1);
});

test('identity change required shows Safety number changed · Review in Contact Info and offers Numbers don’t match in the single modal', async () => {
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    { ...contact, trustRequired: true },
  ]);
  render(<AppShell />);
  await tap(await screen.findByText('Friend'));

  await tap(screen.getByLabelText('View profile for Friend'));
  expect(screen.getByText('Safety number changed · Review')).toBeTruthy();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();

  await tap(screen.getByTestId('profile-verify-safety-number'));
  expect(await screen.findByRole('button', { name: 'Numbers don’t match' })).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Numbers don’t match' }));
  expect(Messenger.cancelIdentity).toHaveBeenCalledTimes(1);
  // Single unified inline banner after mismatch — never two stacked banners.
  expect(screen.getAllByTestId('identity-review-banner')).toHaveLength(1);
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

  // Disconnecting again before resolving the selection queues the photo offline without an error alert.
  jest.mocked(Messenger.sendPhoto).mockResolvedValueOnce(undefined);
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
  await emitAppState('active');
  await act(async () => { resolvePick('/9j/'); });
  await tap(screen.getByLabelText('Send photo'));
  expect(Messenger.sendPhoto).toHaveBeenCalledWith('peer', '/9j/', { queueOffline: true });
  expect(alert).not.toHaveBeenCalled();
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

test.each([
  ['INVITE_INVALID', new ApiError(400, 'invalid', { code: 'INVITE_INVALID' }), 'This code is invalid or has expired. Ask for a new one.'],
  ['429', new ApiError(429, 'too many'), 'Too many attempts. Wait a moment and try again.'],
] as const)('GRACE mode preserves ActivationView draft and %s claim error across foreground resume and Check again', async (_, failure, expectedMessage) => {
  const emitAppState = watchAppState();
  const grace: AccountAccess = { status: 0, mode: 'GRACE', canUseApp: true, canInvite: false, canClaimInvite: true };
  const code = 'A'.repeat(43);
  let resolveRefresh!: (access: AccountAccess) => void;
  jest.mocked(Messenger.refreshAccess)
    .mockResolvedValueOnce(grace)
    .mockResolvedValueOnce(grace)
    .mockReturnValueOnce(new Promise((resolve) => { resolveRefresh = resolve; }));
  jest.mocked(Messenger.claimInvite).mockRejectedValueOnce(failure);

  render(<AppShell />);
  fireEvent.changeText(await screen.findByLabelText('Invite code'), code);
  await tap(screen.getByText('Activate account'));
  expect(screen.getByText(expectedMessage)).toBeTruthy();

  await emitAppState('active');
  expect(screen.getByText(expectedMessage)).toBeTruthy();
  expect(screen.getByLabelText('Invite code')).toHaveDisplayValue(code);

  // Tapping Check again while in GRACE must keep ActivationView and the draft mounted instead of flashing ChatOverview.
  act(() => { fireEvent.press(screen.getByText('Check again')); });
  expect(screen.getByText('Activate your account')).toBeTruthy();
  expect(screen.queryByText('Friend')).toBeNull();
  expect(screen.getByLabelText('Invite code')).toHaveDisplayValue(code);

  await act(async () => { resolveRefresh(grace); });
  expect(screen.getByText(expectedMessage)).toBeTruthy();
  expect(screen.getByLabelText('Invite code')).toHaveDisplayValue(code);
});

test('push sync: concurrent AppState resume during onEnable cannot overwrite denial or grant, and stale pre-onEnable resume is ignored', async () => {
  const emitAppState = watchAppState();
  const notifications = jest.requireMock('../src/service/Notifications');
  let resolveEnableDeny!: (s: { permission: string; registered: boolean; error?: string }) => void;
  let resolveStalePerm!: (p: string) => void;
  let resolveEnableGrant!: (s: { permission: string; registered: boolean; error?: string }) => void;
  notifications.syncPushStatus
    .mockResolvedValueOnce({ permission: 'undetermined', registered: false })
    .mockReturnValueOnce(new Promise((r) => { resolveEnableDeny = r; }))
    .mockReturnValueOnce(new Promise((r) => { resolveEnableGrant = r; }));

  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  expect(await screen.findByText('Enable notifications')).toBeTruthy();

  // Case 1: Android OS permission dialog dismisses and fires AppState -> active while onEnable is pending.
  act(() => { fireEvent.press(screen.getByText('Enable notifications')); });
  notifications.readNotificationPermission.mockResolvedValueOnce('denied');
  await emitAppState('active');
  await act(async () => { resolveEnableDeny({ permission: 'denied', registered: false }); });
  expect(screen.getByText('Allow notifications for D5 in Android settings and try again.')).toBeTruthy();

  // Case 2: AppState resume started BEFORE onEnable and resolves AFTER onEnable must not overwrite enabled state.
  notifications.readNotificationPermission.mockReturnValueOnce(new Promise((r) => { resolveStalePerm = r; }));
  await emitAppState('active');
  act(() => { fireEvent.press(screen.getByText('Enable notifications')); });
  await act(async () => { resolveEnableGrant({ permission: 'enabled', registered: true }); });
  expect(await screen.findByText('Enabled on this device')).toBeTruthy();

  await act(async () => { resolveStalePerm('denied'); });
  expect(screen.getByText('Enabled on this device')).toBeTruthy();
  expect(screen.queryByText('Enable notifications')).toBeNull();
});

test('push sync: revoking OS permission clears stale pushError, and syncPushStatus status.error / onEnable catch record errors', async () => {
  const emitAppState = watchAppState();
  const notifications = jest.requireMock('../src/service/Notifications');
  notifications.syncPushStatus
    .mockResolvedValueOnce({ permission: 'enabled', registered: false, error: 'Firebase unavailable' })
    .mockRejectedValueOnce(new ApiError(401, 'unauthorized'));

  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  expect(await screen.findByText('Firebase unavailable')).toBeTruthy();
  // status.error from syncPushStatus must also be recorded in diagnostics lastError.
  expect(screen.getByText(/Register notifications/)).toBeTruthy();

  // Revoking notification permission in OS settings clears stale pushError.
  notifications.readNotificationPermission.mockResolvedValueOnce('denied');
  await emitAppState('active');
  expect(await screen.findByText('Enable notifications')).toBeTruthy();
  expect(screen.queryByText('Firebase unavailable')).toBeNull();

  // Catching a 401 in onEnable invokes onRelayError (showing Access denied) and records the error.
  await tap(screen.getByText('Enable notifications'));
  await tap(screen.getByLabelText('Back'));
  expect(await screen.findByText('Access denied')).toBeTruthy();
});

test('loadVerboseDeliveryLabels error is reported in diagnostics while keeping false fallback', async () => {
  jest.mocked(loadVerboseDeliveryLabels).mockRejectedValueOnce(new Error('corrupt verbose pref'));
  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  const toggle = await screen.findByLabelText('Show verbose delivery status labels');
  expect(toggle.props.value).toBe(false);
  expect(screen.getByText('Load diagnostics setting')).toBeTruthy();
  expect(screen.queryByText(/corrupt verbose pref/)).toBeNull();
  await tap(screen.getByLabelText('Expand app error'));
  expect(screen.getByText(/corrupt verbose pref/)).toBeTruthy();
});

test('openChat vs Messenger.subscribe race sets messagesError on rejected latest read and skips markRead', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let notify!: () => void;
  jest.mocked(Messenger.subscribe).mockImplementation((listener) => {
    notify = listener;
    return () => {};
  });
  let resolveOpen!: (items: Messenger.ChatMessage[]) => void;
  let rejectSub!: (err: Error) => void;
  jest.mocked(Messenger.getMessages)
    .mockReturnValueOnce(new Promise((resolve) => { resolveOpen = resolve; }))
    .mockReturnValueOnce(new Promise((_, reject) => { rejectSub = reject; }));

  render(<AppShell />);
  const friend = await screen.findByText('Friend');
  act(() => { fireEvent.press(friend); });
  // Subscription triggers a newer loadChatMessages while openChat's read is still in flight.
  act(() => { notify(); });

  // openChat's superseded read settles, then subscription's latest read fails.
  await act(async () => { resolveOpen([]); });
  await act(async () => { rejectSub(new Error('vault read error')); });

  expect(await screen.findByText('Could not load chat history.')).toBeTruthy();
  expect(screen.queryByText('No messages yet')).toBeNull();
  expect(Messenger.markRead).not.toHaveBeenCalled();
});

test('signupFeedback and push state are cleared across transfer onReceived and onMoved', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const notifications = jest.requireMock('../src/service/Notifications');
    notifications.syncPushStatus
      .mockResolvedValueOnce({ permission: 'enabled', registered: false, error: 'Old account push error' })
      .mockResolvedValueOnce({ permission: 'undetermined', registered: false });

    const movedAccount = { userId: 'moved-1', username: 'mover' };
    jest.mocked(Messenger.getAccount).mockResolvedValue(null);
    jest.mocked(Messenger.register).mockRejectedValueOnce(new ApiError(429, 'too many'));
    jest.mocked(Messenger.startReceivingTransfer).mockResolvedValue({
      qr: 'd5-transfer:1:B' + 'A'.repeat(43),
      identityKey: 'B' + 'A'.repeat(43),
      safetyCode: '11111 22222 33333 44444',
    });
    jest.mocked(Messenger.completeReceivingTransfer).mockImplementationOnce(async () => {
      jest.mocked(Messenger.getAccount).mockResolvedValue(movedAccount);
      return movedAccount;
    });
    jest.mocked(Messenger.parseTransferQr).mockReturnValue({ identityKey: 'B' + 'B'.repeat(43), secret: 'secret' });
    jest.mocked(Messenger.describeTransferKey).mockResolvedValue({ safetyCode: '11111 22222 33333 44444' });
    jest.mocked(Messenger.approveTransfer).mockResolvedValue({
      expiresAt: Date.now() + 60_000,
      transferId: 'move',
      receipt: 'proof',
    });
    jest.mocked(Messenger.transferState).mockResolvedValue('moved');
    jest.mocked(Messenger.forgetMovedAccount).mockImplementationOnce(async () => {
      jest.mocked(Messenger.getAccount).mockResolvedValue(null);
    });

    render(<AppShell />);
    fireEvent.changeText(await screen.findByLabelText('Username'), 'mover');
    fireEvent.changeText(screen.getByLabelText('Invite code'), 'A'.repeat(43));
    await tap(screen.getByText('Create account'));
    expect(screen.getByText('Too many attempts. Wait a moment and try again.')).toBeTruthy();

    // Receive account via TransferReceiveView -> onReceived.
    jest.useFakeTimers();
    await tap(screen.getByText('Move from my old phone'));
    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    jest.useRealTimers();
    expect(await screen.findByText('Friend')).toBeTruthy();

    // Verify old account push error showed up, then move account away -> onMoved.
    await tap(screen.getByLabelText('Settings'));
    expect(await screen.findByText('Old account push error')).toBeTruthy();
    await tap(screen.getByLabelText('Back'));

    await tap(screen.getByLabelText('My profile'));
    await tap(await screen.findByText('Move to a new phone'));
    await tap(screen.getByText('Scan code on new phone'));
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' });
    });
    await tap(await screen.findByText('Codes match, move account'));

    // Back on SignupView after onMoved: stale 429 signup error must be gone!
    expect(await screen.findByLabelText('Username')).toBeTruthy();
    expect(screen.queryByText('Too many attempts. Wait a moment and try again.')).toBeNull();

    // Sign into a second account and verify stale push error from the previous account was reset!
    const secondAccount = { userId: 'second-2', username: 'second' };
    jest.mocked(Messenger.getAccount).mockResolvedValue(secondAccount);
    jest.mocked(Messenger.register).mockResolvedValueOnce(secondAccount);
    fireEvent.changeText(screen.getByLabelText('Username'), 'second');
    fireEvent.changeText(screen.getByLabelText('Invite code'), 'B'.repeat(43));
    await tap(screen.getByText('Create account'));
    await tap(await screen.findByLabelText('Settings'));
    expect(screen.queryByText('Old account push error')).toBeNull();
    expect(await screen.findByText('Enable notifications')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test('showPushError after prior registration clears pushEnabled, falls back on empty errors, and keeps Retry registration mounted in flight', async () => {
  const notifications = jest.requireMock('../src/service/Notifications');
  let triggerWatchError!: (err: unknown) => void;
  notifications.watchPush.mockImplementationOnce(async (_onMessage: () => void, onError: (err: unknown) => void) => {
    triggerWatchError = onError;
    return () => {};
  });
  let resolveRetry!: (status: { permission: 'enabled'; registered: boolean }) => void;
  notifications.syncPushStatus
    .mockResolvedValueOnce({ permission: 'enabled', registered: true })
    .mockReturnValueOnce(new Promise((resolve) => { resolveRetry = resolve; }));

  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  expect(await screen.findByText('Enabled on this device')).toBeTruthy();

  // Subsequent background token-rotation error with an empty message must not stay "Enabled on this device".
  await act(async () => { triggerWatchError(new Error('')); });
  expect(screen.queryByText('Enabled on this device')).toBeNull();
  expect(screen.getByText('Could not register notifications.')).toBeTruthy();
  const retryButton = screen.getByLabelText('Retry registration');

  // Tapping Retry registration must keep Retry registration mounted and busy (never falsely "Enabled on this device").
  act(() => { fireEvent.press(retryButton); });
  expect(screen.queryByText('Enabled on this device')).toBeNull();
  expect(screen.getByLabelText('Retry registration').props.accessibilityState).toMatchObject({ busy: true });

  await act(async () => { resolveRetry({ permission: 'enabled', registered: true }); });
  expect(await screen.findByText('Enabled on this device')).toBeTruthy();
});

test('cold-start GRACE resolution does not hijack active newChat or profile subviews, and ActivationView surfaces Check again errors without bouncing', async () => {
  const grace: AccountAccess = { status: 0, mode: 'GRACE', canUseApp: true, canInvite: false, canClaimInvite: true };
  let resolveGraceNewChat!: (access: AccountAccess) => void;
  jest.mocked(Messenger.refreshAccess).mockReturnValueOnce(new Promise((resolve) => { resolveGraceNewChat = resolve; }));

  const first = render(<AppShell />);
  await tap(await screen.findByLabelText('New chat'));
  expect(screen.getByTestId('add-chat-username')).toBeTruthy();

  await act(async () => { resolveGraceNewChat(grace); });
  expect(screen.getByTestId('add-chat-username')).toBeTruthy();
  expect(screen.queryByText('Activate your account')).toBeNull();
  first.unmount();

  let resolveGraceProfile!: (access: AccountAccess) => void;
  jest.mocked(Messenger.refreshAccess)
    .mockReturnValueOnce(new Promise((resolve) => { resolveGraceProfile = resolve; }))
    .mockRejectedValueOnce(new ApiError(429, 'too many'));

  render(<AppShell />);
  await tap(await screen.findByLabelText('My profile'));
  expect(await screen.findByText('Move to a new phone')).toBeTruthy();

  await act(async () => { resolveGraceProfile(grace); });
  expect(screen.getByText('Move to a new phone')).toBeTruthy();
  expect(screen.queryByText('Activate your account')).toBeNull();

  // Returning to chats shows ActivationView; tapping Check again on 429 stays mounted with draft and inline feedback.
  await tap(screen.getByLabelText('Back'));
  expect(await screen.findByText('Activate your account')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Invite code'), 'A'.repeat(43));
  await tap(screen.getByText('Check again'));
  expect(screen.getByText('Activate your account')).toBeTruthy();
  expect(screen.getByLabelText('Invite code')).toHaveDisplayValue('A'.repeat(43));
  expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts. Wait a moment and try again.');
  expect(screen.queryByText('Could not check access')).toBeNull();
});

test('onAddChat forwards relay errors so offline shows Offline · Retry and 401 transitions to Access denied', async () => {
  jest.mocked(Messenger.startChat)
    .mockRejectedValueOnce(new ApiError(0, 'offline'))
    .mockRejectedValueOnce(new ApiError(401, 'unauthorized'));

  render(<AppShell />);
  await tap(await screen.findByLabelText('New chat'));
  fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice');
  await tap(screen.getByTestId('add-chat-submit'));

  // Dismiss modal and verify offline relay error transitioned AppShell to Offline · Retry.
  await tap(screen.getByLabelText('Close'));
  expect(await screen.findByText('Offline · Retry')).toBeTruthy();

  // Reconnect and test 401 during startChat -> Access denied.
  await tap(screen.getByText('Offline · Retry'));
  expect(screen.queryByText('Offline · Retry')).toBeNull();

  await tap(screen.getByLabelText('New chat'));
  fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice');
  await tap(screen.getByTestId('add-chat-submit'));
  expect(await screen.findByText('Access denied')).toBeTruthy();
});

test('ChatOverview hides Code changed for already-verified contacts and shows it whenever trustRequired is true regardless of age', async () => {
  const now = Date.now();
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    {
      userId: 'p-verified',
      username: 'verifiedpeer',
      name: 'VerifiedPeer',
      lastMessage: '',
      updatedAt: 0,
      unread: 0,
      fingerprint: '11111',
      verifiedFingerprint: '11111',
      trustRequired: false,
      identityChangedAt: now - 1000,
    },
    {
      userId: 'p-old-trust',
      username: 'oldtrust',
      name: 'OldTrustPeer',
      lastMessage: '',
      updatedAt: 0,
      unread: 0,
      fingerprint: '22222',
      trustRequired: true,
      identityChangedAt: now - 10 * 24 * 60 * 60 * 1000,
    },
    {
      userId: 'p-no-ts-trust',
      username: 'notstrust',
      name: 'NoTsTrustPeer',
      lastMessage: '',
      updatedAt: 0,
      unread: 0,
      fingerprint: '33333',
      trustRequired: true,
    },
    {
      userId: 'p-recent-unverified',
      username: 'recentunv',
      name: 'RecentUnverifiedPeer',
      lastMessage: '',
      updatedAt: 0,
      unread: 0,
      fingerprint: '44444',
      trustRequired: false,
      identityChangedAt: now - 1000,
    },
  ]);

  render(<AppShell />);
  expect(await screen.findByText('VerifiedPeer')).toBeTruthy();
  expect(screen.getByLabelText('VerifiedPeer')).toBeTruthy();
  expect(screen.queryByLabelText('VerifiedPeer, Security code changed')).toBeNull();
  expect(screen.getByLabelText('OldTrustPeer, Security code changed')).toBeTruthy();
  expect(screen.getByLabelText('NoTsTrustPeer, Security code changed')).toBeTruthy();
  expect(screen.getByLabelText('RecentUnverifiedPeer, Security code changed')).toBeTruthy();
  expect(screen.getAllByText('Code changed')).toHaveLength(3);
});

test('Android hardware Back from TransferSendView returns to ProfileView, matching header Back', async () => {
  const listeners: Array<() => boolean | null | undefined> = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((event, handler) => {
    if (event === 'hardwareBackPress') listeners.push(handler);
    return {
      remove: () => {
        const idx = listeners.lastIndexOf(handler);
        if (idx >= 0) listeners.splice(idx, 1);
      },
    };
  });
  const pressHardwareBack = () => act(async () => {
    for (let i = listeners.length - 1; i >= 0; i--) {
      if (listeners[i]()) break;
    }
  });

  render(<AppShell />);
  await tap(await screen.findByLabelText('My profile'));
  await tap(await screen.findByText('Move to a new phone'));
  expect(await screen.findByText('Scan code on new phone')).toBeTruthy();

  await pressHardwareBack();
  expect(await screen.findByText('Move to a new phone')).toBeTruthy();
  expect(screen.queryByText('Friend')).toBeNull();

  await pressHardwareBack();
  expect(await screen.findByText('Friend')).toBeTruthy();
});

test('fallback screens wrap in ScrollView with safe-area padding, use bodyMd on startup error, and swallow SystemUI errors', async () => {
  const safeArea = jest.requireMock<{ useSafeAreaInsets: () => { top: number; bottom: number } }>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 44, bottom: 34 });
  const systemUi = jest.requireMock<{ setBackgroundColorAsync: (color: string) => Promise<void> }>('expo-system-ui');
  const setBg = jest.spyOn(systemUi, 'setBackgroundColorAsync').mockRejectedValueOnce(new Error('unsupported'));
  const flattenStyle = (style: unknown) =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;

  // 1. Security fallback screen
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({
    setProtectedAsync: jest.fn().mockRejectedValue(new Error('native failure')),
  });
  const secView = render(<AppShell />);
  const secAlert = await screen.findByRole('alert');
  expect(secAlert.parent?.props.contentContainerStyle).toMatchObject({
    paddingTop: 68,
    paddingBottom: 58,
  });
  expect(setBg).toHaveBeenCalled();
  secView.unmount();

  // 2. Startup failure fallback screen (cleanupFailed)
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({
    setProtectedAsync: jest.fn().mockResolvedValue(undefined),
  });
  jest.mocked(Messenger.resumeAccountErasure).mockRejectedValueOnce(new Error('disk'));
  const startupView = render(<AppShell />);
  const startupAlert = await screen.findByRole('alert');
  expect(startupAlert.parent?.props.contentContainerStyle).toMatchObject({
    paddingTop: 68,
    paddingBottom: 58,
  });
  expect(flattenStyle(startupAlert.props.style)).toMatchObject({
    fontSize: LucidTypeScale.bodyMd.fontSize,
    lineHeight: LucidTypeScale.bodyMd.lineHeight,
  });
  startupView.unmount();

  // 3. Access fallback screen (denied)
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(401, 'unauthorized'));
  const accessView = render(<AppShell />);
  const accessHeading = await screen.findByText('Access denied');
  expect(accessHeading.parent?.props.contentContainerStyle).toMatchObject({
    paddingTop: 68,
    paddingBottom: 58,
  });
  accessView.unmount();
});

test('opening a chat whose history fails shows inline Retry without popping a redundant Alert', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(Messenger.getMessages).mockRejectedValueOnce(new Error('vault read error'));

  render(<AppShell />);
  await tap(await screen.findByText('Friend'));
  expect(await screen.findByText('Could not load chat history.')).toBeTruthy();
  expect(screen.getByLabelText('Retry')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test('notification onEnable does not duplicate blocked-in-settings error when status.permission is blocked', async () => {
  const notifications = jest.requireMock('../src/service/Notifications');
  notifications.syncPushStatus
    .mockResolvedValueOnce({ permission: 'undetermined', registered: false })
    .mockResolvedValueOnce({ permission: 'blocked', registered: false });

  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
  await tap(await screen.findByText('Enable notifications'));

  expect(await screen.findByText('Notifications are blocked in device settings.')).toBeTruthy();
  expect(screen.getByText('Open settings')).toBeTruthy();
  expect(screen.queryByText('Allow notifications for D5 in Android settings and try again.')).toBeNull();
});

test('Android hardware Back inside AppShell on TransferReceiveView routes through cancelReceivingTransfer instead of being shadowed by AppShell', async () => {
  jest.mocked(Messenger.getAccount).mockResolvedValue(null);
  jest.mocked(Messenger.startReceivingTransfer).mockResolvedValue({
    qr: 'd5-transfer://offer',
    safetyCode: '1234 5678 9012 3456 7890',
    identityKey: 'id-key-1',
  });
  jest.mocked(Messenger.completeReceivingTransfer).mockResolvedValue(null);
  jest.mocked(Messenger.cancelReceivingTransfer).mockResolvedValue(undefined);

  const listeners: Array<() => boolean> = [];
  const backSpy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    listeners.push(handler as () => boolean);
    return {
      remove: () => {
        const idx = listeners.indexOf(handler as () => boolean);
        if (idx >= 0) listeners.splice(idx, 1);
      },
    };
  });

  try {
    render(<AppShell />);
    await tap(await screen.findByText('Move from my old phone'));
    await screen.findByText('Move your account');

    // Simulate React Native LIFO BackHandler dispatch (most recently added listener first).
    await act(async () => {
      for (let i = listeners.length - 1; i >= 0; i -= 1) {
        if (listeners[i]()) break;
      }
    });

    expect(Messenger.cancelReceivingTransfer).toHaveBeenCalledTimes(1);
    expect(await screen.findByLabelText('Username')).toBeTruthy();
  } finally {
    backSpy.mockRestore();
  }
});

test('GRACE user who continued to ChatOverview sees Offline · Retry on transient offline error and recovers cleanly without relay deadlock', async () => {
  const grace: AccountAccess = {
    status: 0,
    mode: 'GRACE',
    canUseApp: true,
    canInvite: false,
    canClaimInvite: true,
  };
  jest.mocked(Messenger.refreshAccess)
    .mockResolvedValueOnce(grace)
    .mockResolvedValueOnce(grace);
  jest.mocked(Messenger.pollMessages)
    .mockRejectedValueOnce(new ApiError(0, 'offline'))
    .mockResolvedValue(0);

  render(<AppShell />);
  await tap(await screen.findByText('Continue'));
  expect(await screen.findByText('Offline · Retry')).toBeTruthy();

  await tap(screen.getByText('Offline · Retry'));
  await waitFor(() => {
    expect(screen.queryByText('Offline · Retry')).toBeNull();
  });
});

test('PR #75: Theme, Verbose delivery, and Screen security update optimistically with serialized coalescing and rollback-only-on-error', async () => {
  const SecureStore = jest.requireMock<typeof import('expo-secure-store')>('expo-secure-store');
  const setProtectedAsync = jest.fn(async (_enabled: boolean) => {});
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });

  let resolveTheme1!: () => void;
  let resolveTheme2!: () => void;
  jest.mocked(saveThemePreference)
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveTheme1 = resolve; }))
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveTheme2 = resolve; }))
    .mockRejectedValueOnce(new Error('Theme disk full'));

  let resolveVerbose!: () => void;
  jest.mocked(saveVerboseDeliveryLabels)
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveVerbose = resolve; }))
    .mockRejectedValueOnce(new Error('Verbose disk full'));

  let resolveSecSave: (() => void) | undefined;
  const setItemSpy = jest.spyOn(SecureStore, 'setItemAsync')
    .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveSecSave = resolve; }))
    .mockResolvedValue(undefined);

  try {
    render(<AppShell />);
    await tap(await screen.findByLabelText('Settings'));

    // 1. Theme rapid taps: dark -> light -> system -> light -> system coalesce cleanly with serialized writes.
    act(() => {
      fireEvent.press(screen.getByText('Light'));
      fireEvent.press(screen.getByText('System'));
      fireEvent.press(screen.getByText('Light'));
      fireEvent.press(screen.getByText('System'));
    });
    expect(screen.queryByText(/Saving/)).toBeNull();
    expect(saveThemePreference).toHaveBeenCalledTimes(1);
    expect(saveThemePreference).toHaveBeenCalledWith('light');
    expect(screen.UNSAFE_getAllByProps({ accessibilityRole: 'radio' })[0].props.accessibilityState).toEqual({ checked: true });

    await act(async () => { resolveTheme1(); });
    // Coalesced: intermediate 'light' & 'system' duplicates skipped; only final 'system' persists next.
    expect(jest.mocked(saveThemePreference).mock.calls).toEqual([['light'], ['system']]);
    await act(async () => { resolveTheme2(); });

    // Theme write failure rolls back to confirmed 'system' and shows inline alert.
    await act(async () => { fireEvent.press(screen.getByText('Dark')); });
    expect(screen.UNSAFE_getAllByProps({ accessibilityRole: 'radio' })[0].props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByTestId('theme-save-error')).toHaveTextContent(/Could not save appearance/i);

    // 2. Verbose delivery: optimistic flip, no Saving…, rollback on error.
    const verboseToggle = () => screen.getByRole('switch', { name: 'Show verbose delivery status labels' });
    act(() => { fireEvent(verboseToggle(), 'valueChange', true); });
    expect(verboseToggle()).toBeChecked();
    expect(verboseToggle()).toBeEnabled();
    expect(screen.queryByText(/Saving/)).toBeNull();
    await act(async () => { resolveVerbose(); });
    expect(verboseToggle()).toBeChecked();

    await act(async () => { fireEvent(verboseToggle(), 'valueChange', false); });
    expect(verboseToggle()).toBeChecked();
    expect(screen.getByTestId('verbose-delivery-status')).toHaveTextContent('Could not save diagnostics setting.');

    // 3. Screen security rapid toggles through real useScreenSecurity coalesce without throwing and preserve FLAG_SECURE invariants.
    const secToggle = () => screen.getByRole('switch', { name: 'Screen security' });
    expect(secToggle()).toBeChecked();
    await act(async () => {
      fireEvent(secToggle(), 'valueChange', false);
      fireEvent(secToggle(), 'valueChange', true);
      fireEvent(secToggle(), 'valueChange', false);
    });
    expect(secToggle()).not.toBeChecked();
    expect(secToggle()).toBeEnabled();
    expect(screen.queryByText(/Saving/)).toBeNull();
    expect(resolveSecSave).toBeDefined();
    await act(async () => { resolveSecSave?.(); });
    expect(secToggle()).not.toBeChecked();
    expect(screen.getByTestId('screen-security-status')).toHaveTextContent('');
    // Only the coalesced opt-out persisted (no redundant intermediate writes) and native protection stayed armed on signed-in Settings.
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(setItemSpy).toHaveBeenCalledWith('settings.screenSecurity', 'false', expect.any(Object));
    expect(setProtectedAsync).not.toHaveBeenCalledWith(false);
  } finally {
    resolveSecSave?.();
  }
});

test('PR #75: Settings gear badge fetches on session start, shares cache with Settings, never clears on open, and decrements live on Accept/Decline/Block', async () => {
  const req1 = { senderId: '00000000-0000-4000-8000-000000000001', username: 'alice', requestId: '00000000-0000-4000-8000-000000000011' };
  const req2 = { senderId: '00000000-0000-4000-8000-000000000002', username: 'bob', requestId: '00000000-0000-4000-8000-000000000012' };
  const req3 = { senderId: '00000000-0000-4000-8000-000000000003', username: 'carol', requestId: '00000000-0000-4000-8000-000000000013' };
  jest.mocked(Messenger.getDeliveryRequests)
    .mockResolvedValueOnce([req1, req2, req3]) // session start (shared with first Settings open)
    .mockResolvedValueOnce([req1, req2, req3]) // second Settings open after Back
    .mockResolvedValueOnce([req2, req3])       // refresh after Accept @alice
    .mockResolvedValueOnce([req2, req3])       // third Settings open
    .mockResolvedValueOnce([req3])             // refresh after Decline @bob
    .mockResolvedValueOnce([req3])             // fourth Settings open
    .mockResolvedValueOnce([]);                // refresh after Block @carol
  jest.mocked(Messenger.acceptDeliveryRequest).mockResolvedValue(undefined);
  jest.mocked(Messenger.declineDeliveryRequest).mockResolvedValue(undefined);
  jest.mocked(Messenger.blockDeliveryRequest).mockResolvedValue(undefined);

  render(<AppShell />);

  // Session start populates badge "3".
  const badgedBtn = await screen.findByLabelText('Settings, 3 pending contact requests');
  expect(screen.getByText('3', { includeHiddenElements: true })).toBeTruthy();
  expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

  // Opening Settings reuses the fresh cached snapshot without duplicate GET and does NOT clear badge.
  await tap(badgedBtn);
  expect(await screen.findByText('@alice')).toBeTruthy();
  expect(screen.getByText('@bob')).toBeTruthy();
  expect(screen.getByText('@carol')).toBeTruthy();
  expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

  // Backing out without resolving requests keeps badge at "3".
  await tap(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Settings, 3 pending contact requests')).toBeTruthy();

  // Accept @alice -> decrements badge to "2".
  await tap(screen.getByLabelText('Settings, 3 pending contact requests'));
  await tap(await screen.findByLabelText('Accept request from alice'));
  await tap(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Settings, 2 pending contact requests')).toBeTruthy();

  // Decline @bob -> decrements badge to "1".
  await tap(screen.getByLabelText('Settings, 2 pending contact requests'));
  await tap(await screen.findByLabelText('Decline request from bob'));
  await tap(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Settings, 1 pending contact request')).toBeTruthy();
  expect(screen.getByText('1', { includeHiddenElements: true })).toBeTruthy();

  // Block @carol -> decrements badge to 0 and hides it.
  await tap(screen.getByLabelText('Settings, 1 pending contact request'));
  await tap(await screen.findByLabelText('Block request from carol'));
  await tap(screen.getByLabelText('Back'));
  expect(screen.getByLabelText('Settings')).toBeTruthy();
  expect(screen.queryByTestId('settings-request-badge', { includeHiddenElements: true })).toBeNull();
});

test('PR #75: opening Settings joins an in-flight background delivery-request fetch (single-flight) without duplicate GET', async () => {
  jest.useFakeTimers();
  try {
    const req = { senderId: '00000000-0000-4000-8000-000000000001', username: 'alice', requestId: '00000000-0000-4000-8000-000000000011' };
    let resolveFetch!: (rows: typeof req[]) => void;
    jest.mocked(Messenger.getDeliveryRequests).mockImplementationOnce(
      () => new Promise((resolve) => { resolveFetch = resolve; }),
    );

    render(<AppShell />);
    await act(async () => {});
    // Trigger the 150ms session-start fetch while keeping it pending.
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    // Open Settings while the background fetch is still in flight -> InboxProtection joins the same promise.
    await tap(screen.getByLabelText('Settings'));
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    await act(async () => { resolveFetch([req]); });
    expect(await screen.findByText('@alice')).toBeTruthy();
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    // Backing out shows the synced badge "1".
    await tap(screen.getByLabelText('Back'));
    expect(screen.getByLabelText('Settings, 1 pending contact request')).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});

test('PR #75: badge refreshes on foreground resume with 30s cooldown, push wake, and 60s foreground interval while pausing in Settings', async () => {
  jest.useFakeTimers();
  try {
    const emitAppState = watchAppState();
    let triggerPush!: () => void;
    const notifications = jest.requireMock('../src/service/Notifications');
    notifications.watchPush.mockImplementationOnce(async (onMessage: () => void) => {
      triggerPush = onMessage;
      return () => {};
    });

    const mkReq = (n: number) => ({
      senderId: `00000000-0000-4000-8000-00000000000${n}`,
      username: `user${n}`,
      requestId: `00000000-0000-4000-8000-00000000001${n}`,
    });
    jest.mocked(Messenger.getDeliveryRequests)
      .mockResolvedValueOnce([mkReq(1)])
      .mockResolvedValueOnce([mkReq(1), mkReq(2)])
      .mockResolvedValueOnce([mkReq(1), mkReq(2), mkReq(3)])
      .mockResolvedValueOnce([mkReq(1), mkReq(2), mkReq(3), mkReq(4)]);

    render(<AppShell />);
    await act(async () => {});
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(screen.getByLabelText('Settings, 1 pending contact request')).toBeTruthy();
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    // Foreground resume within 30s cooldown must NOT trigger an extra fetch.
    await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
    await emitAppState('active');
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    // Foreground resume after 30s cooldown fetches updated count (2).
    await act(async () => { await jest.advanceTimersByTimeAsync(25_000); });
    await emitAppState('active');
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Settings, 2 pending contact requests')).toBeTruthy();

    // Push wake bypasses cooldown and immediately fetches updated count (3).
    await act(async () => { triggerPush(); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText('Settings, 3 pending contact requests')).toBeTruthy();

    // 60s foreground interval fetches updated count (4).
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(4);
    expect(screen.getByLabelText('Settings, 4 pending contact requests')).toBeTruthy();

    // Opening Settings pauses background 60s interval polling.
    await tap(screen.getByLabelText('Settings, 4 pending contact requests'));
    const callsInSettings = jest.mocked(Messenger.getDeliveryRequests).mock.calls.length;
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(callsInSettings);
  } finally {
    jest.useRealTimers();
  }
});

test.each([404, 405, 501] as const)('PR #75: HTTP %s disables background delivery-request polling silently without recording diagnostics error', async (status) => {
  jest.useFakeTimers();
  try {
    const emitAppState = watchAppState();
    let triggerPush!: () => void;
    const notifications = jest.requireMock('../src/service/Notifications');
    notifications.watchPush.mockImplementationOnce(async (onMessage: () => void) => {
      triggerPush = onMessage;
      return () => {};
    });
    jest.mocked(Messenger.getDeliveryRequests).mockRejectedValue(new ApiError(status, 'unsupported'));

    render(<AppShell />);
    await act(async () => {});
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Settings')).toBeTruthy();
    expect(screen.queryByTestId('settings-request-badge', { includeHiddenElements: true })).toBeNull();

    // Subsequent resume, push wake, and 60s interval make ZERO further background calls.
    await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
    await emitAppState('active');
    await act(async () => { triggerPush(); });
    expect(Messenger.getDeliveryRequests).toHaveBeenCalledTimes(1);

    // Diagnostics lastError remains clean ("None").
    await tap(screen.getByLabelText('Settings'));
    expect(screen.getAllByText('None').length).toBeGreaterThanOrEqual(2);
  } finally {
    jest.useRealTimers();
  }
});

test('PR #75: badge fetch is gated on accountUserId (offline makes zero calls) and resets when offline', async () => {
  jest.useFakeTimers();
  try {
    const emitAppState = watchAppState();
    const req = { senderId: '00000000-0000-4000-8000-000000000001', username: 'alice', requestId: '00000000-0000-4000-8000-000000000011' };
    jest.mocked(Messenger.refreshAccess).mockRejectedValue(new ApiError(0, 'offline'));
    jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([req]);

    render(<AppShell />);
    await act(async () => {});
    await act(async () => { await jest.advanceTimersByTimeAsync(65_000); });
    expect(screen.getByText('Offline · Retry')).toBeTruthy();
    expect(Messenger.getDeliveryRequests).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Settings')).toBeTruthy();

    // Reconnect -> accountUserId becomes active -> session-start fetch shows badge "1".
    jest.mocked(Messenger.refreshAccess)
      .mockResolvedValueOnce(verified)
      .mockRejectedValueOnce(new ApiError(0, 'offline'));
    await tap(screen.getByText('Offline · Retry'));
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    expect(screen.getByLabelText('Settings, 1 pending contact request')).toBeTruthy();

    // Going offline clears accountUserId and resets badge cleanly to 0.
    await emitAppState('active');
    expect(screen.getByText('Offline · Retry')).toBeTruthy();
    expect(screen.getByLabelText('Settings')).toBeTruthy();
    expect(screen.queryByTestId('settings-request-badge', { includeHiddenElements: true })).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('PR #75: useScreenSecurity rapid toggles on optional screen coalesce without throwing, preserve native FLAG_SECURE order, and roll back on error', async () => {
  const SecureStore = jest.requireMock<typeof import('expo-secure-store')>('expo-secure-store');
  const order: string[] = [];
  let resolveRelease: (() => void) | undefined;
  const setProtectedAsync = jest.fn((enabled: boolean) => {
    order.push(`native:${enabled}`);
    if (!enabled && !resolveRelease) {
      return new Promise<void>((resolve) => { resolveRelease = resolve; });
    }
    return Promise.resolve();
  });
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (_k, value) => {
    order.push(`save:${value}`);
  });
  // Signed-out Settings is an optional screen (sensitive = false), so opt-out actually releases native protection.
  jest.mocked(Messenger.getAccount).mockResolvedValue(null);

  try {
    render(<AppShell />);
    await tap(await screen.findByLabelText('Settings'));
    const secToggle = () => screen.getByRole('switch', { name: 'Screen security' });
    expect(secToggle()).toBeChecked();
    order.length = 0;

    // Start opt-out (save:false runs before native:false; native:false pauses on resolveRelease).
    await act(async () => { fireEvent(secToggle(), 'valueChange', false); });
    expect(order).toEqual(['save:false', 'native:false']);
    expect(secToggle()).not.toBeChecked();

    // While native:false is still in flight, rapidly toggle back ON -> coalesces without throwing!
    act(() => { fireEvent(secToggle(), 'valueChange', true); });
    expect(secToggle()).toBeChecked();
    expect(screen.getByTestId('screen-security-status')).toHaveTextContent('');

    // Complete release -> coalesced opt-in runs native:true BEFORE save:true!
    await act(async () => { resolveRelease?.(); });
    expect(order).toEqual(['save:false', 'native:false', 'native:true', 'save:true']);
    expect(secToggle()).toBeChecked();
    expect(screen.getByTestId('screen-security-status')).toHaveTextContent('');

    // Simulated storage error rolls back switch to ON and shows inline alert.
    jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValueOnce(new Error('keychain locked'));
    await act(async () => { fireEvent(secToggle(), 'valueChange', false); });
    expect(secToggle()).toBeChecked();
    expect(screen.getByTestId('screen-security-status')).toHaveTextContent('Could not save screen security. Try again.');
  } finally {
    resolveRelease?.();
  }
});

test('ChatView stacked banners use responsive reviewOverlay cap and Contact Rename avoids keyboard while enforcing soft 60-grapheme limit', async () => {
  const flattenStyle = (style: unknown) =>
    Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;
  const keyboardListeners: Record<string, Set<(event?: { endCoordinates?: { height?: number } }) => void>> = {};
  const addListenerSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((event: string, listener: any) => {
    (keyboardListeners[event] ??= new Set()).add(listener);
    return {
      remove: () => { keyboardListeners[event]?.delete(listener); },
    } as any;
  });

  try {
    // Open chat while offline + trustRequired + held message so 2 stacked banners render in reviewOverlay.
    jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
    jest.mocked(Messenger.getContacts).mockResolvedValue([
      { ...contact, trustRequired: true },
    ]);
    jest.mocked(Messenger.getMessages).mockResolvedValue([
      { id: 'held-1', text: 'Waiting on verification', isSent: true, timestamp: 1000, held: true },
    ]);
    jest.mocked(Messenger.renameContact).mockResolvedValue(undefined);

    render(<AppShell />);
    await tap(await screen.findByText('Friend'));

    // Both stacked banners are rendered inside reviewOverlay with a responsive numeric cap and visible scrollbar.
    expect(screen.getByText('Offline · Retry')).toBeTruthy();
    expect(screen.getByText('Verify safety number')).toBeTruthy();
    expect(screen.getByText('Cancel held messages')).toBeTruthy();
    const overlay = screen.getByTestId('chat-review-overlay');
    const overlayStyle = flattenStyle(overlay.props.style);
    expect(typeof overlayStyle.maxHeight).toBe('number');
    expect(overlayStyle.maxHeight).toBeGreaterThanOrEqual(240);
    expect(overlayStyle.maxHeight).not.toBe('45%');
    const reviewScroll = overlay.children[0] as any;
    expect(reviewScroll.props.showsVerticalScrollIndicator).toBe(true);

    // Open Contact Profile -> Edit display name.
    await tap(screen.getByLabelText('View profile for Friend'));
    await tap(screen.getByLabelText('Edit display name'));

    // Android keyboardDidShow updates modal bottom padding and upper-half alignment without shrinking the backdrop.
    act(() => {
      keyboardListeners.keyboardDidShow?.forEach((fn) => fn({ endCoordinates: { height: 310 } }));
    });
    const kav = screen.getByTestId('contact-modal-keyboard-avoiding');
    expect(kav.props.behavior).toBeUndefined();
    expect(kav.props.enabled).toBe(false);
    const modalScrollStyle = flattenStyle(screen.getByTestId('contact-modal-scroll').props.contentContainerStyle);
    expect(modalScrollStyle.justifyContent).toBe('flex-start');
    expect(modalScrollStyle.paddingBottom).toBe(16 + 310);

    // Manually dismissing the keyboard returns the rename card to centered alignment.
    act(() => {
      keyboardListeners.keyboardDidHide?.forEach((fn) => fn());
    });
    const dismissedScrollStyle = flattenStyle(screen.getByTestId('contact-modal-scroll').props.contentContainerStyle);
    expect(dismissedScrollStyle.justifyContent).toBe('center');
    expect(dismissedScrollStyle.paddingBottom).toBe(16);

    // Soft limit blocks Save at 62 chars, allows Save at 60 chars, and persists via Messenger.renameContact.
    const input = screen.getByLabelText('Contact name');
    fireEvent(input, 'focus');
    fireEvent.changeText(input, 'a'.repeat(62));
    expect(screen.getByText('-2')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('Display name must be 60 characters or less.');
    expect(screen.getByRole('button', { name: 'Save' }).props.disabled).toBe(true);
    await tap(screen.getByRole('button', { name: 'Save' }));
    expect(Messenger.renameContact).not.toHaveBeenCalled();

    const validName = 'a'.repeat(60);
    fireEvent.changeText(input, validName);
    expect(screen.getByText('0 left')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' }).props.disabled).toBe(false);

    await tap(screen.getByRole('button', { name: 'Save' }));
    expect(Messenger.renameContact).toHaveBeenCalledWith('peer', validName);
  } finally {
    addListenerSpy.mockRestore();
  }
});
