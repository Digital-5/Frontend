import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import * as Expo from 'expo';
import * as SecureStore from 'expo-secure-store';
import { ApiError } from '../src/service/api';
import { DeliveryDeniedError } from '../src/service/DeliveryDenied';
import { pickChatPhoto } from '../src/views/photoPicker';
import AppShell from '../src/views/AppShell';
import * as Messenger from '../src/service/Messenger';

jest.mock('../src/components', () => ({ Icon: 'Icon', SafetyNumber: jest.requireActual('../src/components/SafetyNumber').default, ChatHeader: jest.requireActual('../src/components/ChatHeader').default }));
jest.mock('../src/service/AppStats', () => ({ getAppStats: () => ({}) }));
jest.mock('../src/service/LocalStore', () => ({ read: async () => false, peek: () => false }));
jest.mock('../src/service/crashLog', () => ({ loadCrashReport: async () => '' }));
jest.mock('../src/service/api', () => ({ ...jest.requireActual('../src/service/api'), checkServer: async () => ({ state: 'Online', checkedAt: 1, durationMs: 1 }) }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test', loadApiUrl: async () => {}, loadThemePreference: async () => 'light', POLL_INTERVAL_MS: 60000 }));
jest.mock('../src/service/Messenger', () => ({
  resumeAccountErasure: async () => {},
  getPendingUsername: async () => undefined,
  loadInvitation: jest.fn(),
  refreshAccess: jest.fn(),
  confirmIdentity: jest.fn(), getOwnSafetyNumber: async () => 'own-code', getAccount: async () => ({ userId: 'me' }), getContacts: jest.fn(), getProfile: async () => ({ displayName: '', status: '' }),
  getMessages: jest.fn(), getPhotoData: async () => null, sendPhoto: jest.fn(), retryMessage: jest.fn(), sendText: jest.fn(), subscribe: () => () => {}, markRead: async () => {},
  pollMessages: async () => 0, replenishPreKeys: async () => {},
  getInboxProtection: jest.fn(), enableInboxProtection: jest.fn(), getDeliveryRequests: jest.fn(), requestDelivery: jest.fn(),
  acceptDeliveryRequest: jest.fn(), declineDeliveryRequest: jest.fn(), blockDeliveryRequest: jest.fn(),
  startChat: jest.fn(), getDeliveryGrant: jest.fn(), setDeliveryGrant: jest.fn(),
}));
const tap = (node: ReturnType<typeof screen.getByText>) => act(async () => { fireEvent.press(node); });
async function openProfile(name: string) {
  await tap(await screen.findByLabelText('New chat'));
  fireEvent.changeText(screen.getByTestId('add-chat-username'), name);
  await tap(screen.getByTestId('add-chat-submit'));
  await tap(screen.getByLabelText(`View profile for ${name}`));
}
const read = jest.mocked(Messenger.getDeliveryGrant), save = jest.mocked(Messenger.setDeliveryGrant);
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(Messenger.refreshAccess).mockResolvedValue({
    status: 1, mode: 'ENFORCED', canUseApp: true, canInvite: true, canClaimInvite: false,
  });
  jest.mocked(Messenger.getContacts).mockResolvedValue([]);
  jest.mocked(Messenger.startChat).mockImplementation(async name => ({ name, username: name, userId: `${name}-id`,
    lastMessage: '', updatedAt: 0, unread: 0 }));
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
  jest.mocked(Messenger.loadInvitation).mockResolvedValue(null);
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(true);
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([]);
  read.mockResolvedValue(false); save.mockResolvedValue(undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

test('offline chat list keeps settings and local profiles accessible without checking delivery grants', async () => {
  jest.mocked(Messenger.refreshAccess).mockRejectedValueOnce(new ApiError(0, 'offline'));
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    { name: 'alice', userId: 'alice-id', lastMessage: '', updatedAt: 0, unread: 0 },
  ]);
  render(<AppShell />);
  await screen.findByText('Offline · Retry');
  await tap(screen.getByLabelText('Settings'));
  expect(Messenger.loadInvitation).not.toHaveBeenCalled();
  expect(Messenger.getInboxProtection).not.toHaveBeenCalled();
  await tap(screen.getByLabelText('Back'));
  await tap(screen.getByText('alice'));
  await tap(screen.getByLabelText('View profile for alice'));
  expect(read).not.toHaveBeenCalled();
  await tap(screen.getByText('Close'));
  await tap(screen.getByText('Offline · Retry'));
  await tap(screen.getByLabelText('View profile for alice'));
  expect(read).toHaveBeenCalledWith('alice-id');
});

test('new contact entry waits for protection, then the chat and profile remain protected through a background edit', async () => {
  jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue('false');
  const setProtectedAsync = jest.fn(async (_enabled: boolean) => {});
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  const listeners = new Set<(status: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } };
  });
  const change = (state: AppStateStatus) => act(async () => { listeners.forEach(listener => listener(state)); });
  render(<AppShell />);
  const newChat = await screen.findByLabelText('New chat');
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
  let confirm!: () => void;
  setProtectedAsync.mockImplementationOnce(() => new Promise<void>(resolve => { confirm = resolve; }));
  await tap(newChat);
  expect(setProtectedAsync).toHaveBeenLastCalledWith(true);
  expect(screen.getByTestId('privacy-cover')).toBeTruthy();
  expect(screen.queryByTestId('add-chat-username')).toBeNull();
  expect(screen.queryByTestId('add-chat-scan-qr')).toBeNull();
  await act(async () => confirm());
  expect(screen.queryByTestId('privacy-cover')).toBeNull();
  fireEvent.changeText(screen.getByTestId('add-chat-username'), 'alice');
  await tap(screen.getByTestId('add-chat-submit'));
  expect(setProtectedAsync.mock.calls).toEqual([[true], [false], [true]]);
  await tap(screen.getByLabelText('View profile for alice'));
  await tap(screen.getByLabelText('Edit display name'));
  fireEvent.changeText(screen.getByLabelText('Contact name'), 'Draft name');
  await change('background');
  expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
  await change('active');
  expect(screen.queryByTestId('privacy-cover')).toBeNull();
  expect(screen.getByDisplayValue('Draft name')).toBeTruthy();
  expect(setProtectedAsync).toHaveBeenLastCalledWith(true);
});

test('opening an existing chat from a capturable list waits for native protection', async () => {
  jest.mocked(Messenger.getContacts).mockResolvedValue([
    { name: 'alice', username: 'alice', userId: 'alice-id', lastMessage: '', updatedAt: 0, unread: 0 },
  ]);
  jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue('false');
  const setProtectedAsync = jest.fn(async (_enabled: boolean) => {});
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  render(<AppShell />);
  const contact = await screen.findByText('alice');
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
  let confirm!: () => void;
  setProtectedAsync.mockImplementationOnce(() => new Promise<void>(resolve => { confirm = resolve; }));
  await tap(contact);
  expect(setProtectedAsync).toHaveBeenLastCalledWith(true);
  expect(screen.queryByLabelText('View profile for alice')).toBeNull();
  await act(async () => confirm());
  expect(screen.getByLabelText('View profile for alice')).toBeTruthy();
});

test('opening a profile shows no known-rejected number and does not confirm or send', async () => {
  jest.mocked(Messenger.startChat).mockResolvedValue({ name: 'alice', userId: 'alice-id', lastMessage: '',
    updatedAt: 0, unread: 0, fingerprint: 'obsolete', rejectedFingerprint: 'obsolete', trustRequired: true });
  render(<AppShell />); await openProfile('alice');
  expect(screen.queryByLabelText('Safety number obsolete')).toBeNull();
  expect(screen.getByText(/current safety number is unavailable/i)).toBeTruthy();
  expect(Messenger.confirmIdentity).not.toHaveBeenCalled();
  expect(Messenger.sendText).not.toHaveBeenCalled(); expect(Messenger.sendPhoto).not.toHaveBeenCalled();
});

test('an unknown or uncertain grant offers a read-only retry, never a guessed toggle', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  render(<AppShell />); await openProfile('alice');
  expect(screen.queryByText('Allow delivery')).toBeNull();
  expect(screen.queryByText('Revoke delivery')).toBeNull();
  await tap(screen.getByText('Check permission again'));
  save.mockRejectedValueOnce(new Error('lost response'));
  await tap(screen.getByText('Allow delivery'));
  expect(screen.queryByText('Revoke delivery')).toBeNull();
  read.mockResolvedValueOnce(true); // The write reached the server, but the response was lost.
  await tap(screen.getByText('Check permission again'));
  expect(screen.getByText('Revoke delivery')).toBeTruthy();
  expect(save.mock.calls).toEqual([['alice-id', true]]);
  await tap(screen.getByText('Revoke delivery'));
  expect(save).toHaveBeenLastCalledWith('alice-id', false);
});

test.each(['load', 'save'])('a late profile %s cannot update the next contact', async action => {
  let finish!: () => void;
  if (action === 'load') read.mockImplementationOnce(() => new Promise(r => { finish = () => r(true); }));
  else save.mockImplementationOnce(() => new Promise(r => { finish = r; }));
  render(<AppShell />); await openProfile('alice');
  if (action === 'save') await tap(screen.getByText('Allow delivery'));
  await tap(screen.getByText('Close'));
  await tap(screen.getByLabelText('Back to chats'));
  await openProfile('bobby');
  await act(async () => finish());
  expect(screen.getByText('Allow delivery')).toBeTruthy();
  expect(screen.queryByText('Revoke delivery')).toBeNull();
  expect(read.mock.calls.map(([peer]) => peer)).toEqual(['alice-id', 'bobby-id']);
});
test('denied sends explain the recipient action in chat and in the photo retry alert', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'one', text: 'hello', timestamp: 1, isSent: true, failed: true, failureReason: 'deliveryDenied' },
    { id: 'two', text: 'Photo', timestamp: 2, isSent: true, photo: { state: 'permissionRequired', transfer: 'attempt' } },
  ]);
  jest.mocked(Messenger.retryMessage).mockRejectedValue(new DeliveryDeniedError());
  jest.mocked(Messenger.sendPhoto).mockRejectedValue(new DeliveryDeniedError());
  jest.mocked(pickChatPhoto).mockResolvedValue('jpeg');
  render(<AppShell />); await openProfile('alice'); await tap(screen.getByText('Close'));
  expect(screen.getAllByText(/ask .*allow delivery/i)).toHaveLength(2);
  await tap(screen.getByLabelText(/^Sent photo, .*Delivery not allowed$/));
  await tap(screen.getByLabelText('Choose a photo'));
  expect(Alert.alert).toHaveBeenCalledTimes(2);
  expect(jest.mocked(Alert.alert).mock.calls.every(([, message]) => /ask .*allow delivery/i.test(message ?? ''))).toBe(true);
});
async function settings() {
  render(<AppShell />);
  await tap(await screen.findByLabelText('Settings'));
}

test('opting out in member settings releases only on the list, not while loading an invite', async () => {
  const setProtectedAsync = jest.fn(async (_enabled: boolean) => {});
  jest.spyOn(Expo, 'requireNativeModule').mockReturnValue({ setProtectedAsync });
  await settings();
  await act(async () => { fireEvent(screen.getByLabelText('Screen security'), 'valueChange', false); });
  expect(setProtectedAsync.mock.calls).toEqual([[true]]);
  await tap(screen.getByLabelText('Back'));
  expect(setProtectedAsync).toHaveBeenLastCalledWith(false);
  let confirm!: () => void;
  setProtectedAsync.mockImplementationOnce(() => new Promise<void>(resolve => { confirm = resolve; }));
  await tap(screen.getByLabelText('Settings'));
  expect(screen.queryByText('Invitations')).toBeNull();
  expect(Messenger.loadInvitation).toHaveBeenCalledTimes(1);
  await act(async () => confirm());
  expect(Messenger.loadInvitation).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Screen security')).not.toBeChecked();
  expect(setProtectedAsync).toHaveBeenLastCalledWith(true);
});

test('missing request support never offers opt-in, even when settings alone report off', async () => {
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(false);
  jest.mocked(Messenger.getDeliveryRequests).mockRejectedValue(new ApiError(404, 'Not found'));
  await settings();
  expect(screen.getByText(/relay does not support/i)).toBeTruthy();
  expect(screen.queryByText('Enable inbox protection')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

test('a lost enable response requires a read, not another write or an unprotected fallback', async () => {
  jest.mocked(Messenger.getInboxProtection).mockResolvedValueOnce(false);
  jest.mocked(Messenger.enableInboxProtection).mockRejectedValue(new Error('offline'));
  await settings(); await tap(screen.getByText('Enable inbox protection'));
  expect(screen.queryByText('Enable inbox protection')).toBeNull();
  await tap(screen.getByText('Check inbox again'));
  expect(screen.getByText('Inbox protection is on')).toBeTruthy();
  expect(screen.queryByText(/disable inbox protection|enable inbox protection/i)).toBeNull();
  expect(Messenger.enableInboxProtection).toHaveBeenCalledTimes(1);
});

const pending = { senderId: 's1', username: 'reader', requestId: 'request-1' };
test.each(['Accept', 'Decline', 'Block'] as const)('%s acts only on the listed sender and refreshes pending requests', async action => {
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValueOnce([pending]);
  await settings();
  expect(screen.getByText('@reader')).toBeTruthy();
  await tap(screen.getByLabelText(`${action} request from reader`));
  expect(save).not.toHaveBeenCalled();
  expect(jest.mocked(Messenger.acceptDeliveryRequest).mock.calls).toEqual(action === 'Accept' ? [['s1', 'request-1']] : []);
  expect(jest.mocked(Messenger.declineDeliveryRequest).mock.calls).toEqual(action === 'Decline' ? [['s1']] : []);
  expect(jest.mocked(Messenger.blockDeliveryRequest).mock.calls).toEqual(action === 'Block' ? [['s1']] : []);
  expect(screen.queryByText('@reader')).toBeNull();
  expect(screen.getByText('No pending requests')).toBeTruthy();
});

test('requesting to send is independent of inbound permission and does not send the draft', async () => {
  read.mockResolvedValue(true);
  render(<AppShell />); await openProfile('alice'); await tap(screen.getByText('Close'));
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'not a request payload');
  await tap(screen.getByLabelText('View profile for alice'));
  expect(Messenger.requestDelivery).not.toHaveBeenCalled();
  await tap(screen.getByText('Request permission to send'));
  expect(Messenger.requestDelivery).toHaveBeenCalledWith('alice-id');
  expect(screen.getByText(/does not mean you can send/i)).toBeTruthy();
  expect(save).not.toHaveBeenCalled(); expect(Messenger.sendText).not.toHaveBeenCalled();
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  await tap(screen.getByText('Close'));
  expect(screen.getByDisplayValue('not a request payload')).toBeTruthy();
});

test('unsupported relay offers neither outbound request nor a guessed grant toggle', async () => {
  jest.mocked(Messenger.getInboxProtection).mockRejectedValue(new ApiError(405, 'Not supported'));
  render(<AppShell />); await openProfile('alice');
  expect(screen.getByText(/relay does not support/i)).toBeTruthy();
  expect(screen.queryByText('Allow delivery')).toBeNull();
  expect(screen.queryByText('Request permission to send')).toBeNull();
});
test('rate-limited requests do not claim approval, send content or grant the reverse direction', async () => {
  jest.mocked(Messenger.requestDelivery).mockRejectedValue(new ApiError(429, 'Rate limited'));
  render(<AppShell />); await openProfile('alice');
  await tap(screen.getByText('Request permission to send'));
  expect(screen.getByText(/request limit reached/i)).toBeTruthy();
  expect(screen.queryByText(/request submitted/i)).toBeNull();
  expect(save).not.toHaveBeenCalled(); expect(Messenger.sendText).not.toHaveBeenCalled();
});

test('an unsuccessful decision cannot show an empty inbox or automatically repeat a grant', async () => {
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([pending]);
  jest.mocked(Messenger.acceptDeliveryRequest).mockRejectedValueOnce(new Error('lost response'));
  await settings(); await tap(screen.getByLabelText('Accept request from reader'));
  expect(screen.queryByText('No pending requests')).toBeNull();
  expect(screen.queryByLabelText('Accept request from reader')).toBeNull();
  await tap(screen.getByText('Check inbox again'));
  expect(screen.getByLabelText('Accept request from reader')).toBeTruthy();
  expect(Messenger.acceptDeliveryRequest).toHaveBeenCalledTimes(1);
});

test('a stale approval requires a new decision on the refreshed request', async () => {
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValueOnce([pending]).mockResolvedValueOnce([{ ...pending, requestId: 'new' }]);
  jest.mocked(Messenger.acceptDeliveryRequest).mockRejectedValueOnce(new ApiError(409, 'stale', { code: 'STALE_DELIVERY_REQUEST' }));
  await settings(); await tap(screen.getByText('Accept'));
  expect(screen.getByText(/no longer current/i)).toBeTruthy();
  await tap(screen.getByText('Check inbox again'));
  expect(Messenger.acceptDeliveryRequest).toHaveBeenCalledTimes(1);
  await tap(screen.getByText('Accept'));
  expect(Messenger.acceptDeliveryRequest).toHaveBeenLastCalledWith('s1', 'new');
  expect(save).not.toHaveBeenCalled();
});

test('without opt-in, a missing explicit grant is not described as a closed inbox', async () => {
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(false);
  render(<AppShell />); await openProfile('alice');
  expect(screen.getByText(/revoking a grant alone does not prevent delivery/i)).toBeTruthy();
  expect(screen.queryByText('Delivery not allowed')).toBeNull();
});
