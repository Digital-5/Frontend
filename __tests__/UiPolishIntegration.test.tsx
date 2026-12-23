import '../test/chatHost';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, BackHandler, type AppStateStatus } from 'react-native';
import * as Expo from 'expo';
import * as Messenger from '../src/service/Messenger';
import { pickChatPhoto } from '../src/views/photoPicker';
import { ApiError, setRelayAccess, type AccountAccess } from '../src/service/api';
import {
  loadThemePreference,
  loadVerboseDeliveryLabels,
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
    jest.mocked(Messenger.parseTransferQr).mockReturnValue('B' + 'B'.repeat(43));
    jest.mocked(Messenger.describeTransferKey).mockResolvedValue({ safetyCode: '11111 22222 33333 44444' });
    jest.mocked(Messenger.approveTransfer).mockResolvedValue({ expiresAt: Date.now() + 60_000 });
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
    await tap(screen.getByText('Codes match, move account'));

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
