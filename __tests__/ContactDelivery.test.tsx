import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, type AppStateStatus } from 'react-native';
import * as Expo from 'expo';
import * as SecureStore from 'expo-secure-store';
import { ApiError } from '../src/service/api';
import { DeliveryDeniedError } from '../src/service/DeliveryDenied';
import { pickChatPhoto } from '../src/views/photoPicker';
import AppShell from '../src/views/AppShell';
import { DeliveryGrantControl } from '../src/components/DeliveryGrantControl';
import { palettes } from '../src/theme/lucidColors';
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
  pendingPhoneMove: async () => undefined,
  loadInvitation: jest.fn(),
  refreshAccess: jest.fn(),
  confirmIdentity: jest.fn(), getOwnSafetyNumber: async () => 'own-code', getAccount: async () => ({ userId: 'me' }), getContacts: jest.fn(), getProfile: async () => ({ displayName: '', status: '' }),
  getMessages: jest.fn(), getPhotoData: async () => null, sendPhoto: jest.fn(), retryMessage: jest.fn(), sendText: jest.fn(), subscribe: () => () => {}, markRead: async () => {},
  pollMessages: async () => 0, replenishPreKeys: async () => {},
  getInboxProtection: jest.fn(), enableInboxProtection: jest.fn(), getDeliveryRequests: jest.fn(), requestDelivery: jest.fn(),
  acceptDeliveryRequest: jest.fn(), declineDeliveryRequest: jest.fn(), blockDeliveryRequest: jest.fn(),
  getBlockedContacts: jest.fn(), unblockContact: jest.fn(),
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
  jest.mocked(Messenger.getBlockedContacts).mockResolvedValue([]);
  jest.mocked(Messenger.unblockContact).mockResolvedValue(undefined);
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
  expect(Messenger.getBlockedContacts).not.toHaveBeenCalled();
  await tap(screen.getByLabelText('Back'));
  await tap(screen.getByText('alice'));
  await tap(screen.getByLabelText('View profile for alice'));
  expect(read).not.toHaveBeenCalled();
  expect(Messenger.getBlockedContacts).not.toHaveBeenCalled();
  await tap(screen.getByText('Close'));
  await tap(screen.getByText('Offline · Retry'));
  await tap(screen.getByLabelText('View profile for alice'));
  expect(read).toHaveBeenCalledWith('alice-id');
  expect(Messenger.getBlockedContacts).toHaveBeenCalled();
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
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  expect(screen.queryByText(/obsolete/)).toBeNull();
  expect(screen.getByText('Safety number changed · Review')).toBeTruthy();
  expect(Messenger.confirmIdentity).not.toHaveBeenCalled();
  expect(Messenger.sendText).not.toHaveBeenCalled(); expect(Messenger.sendPhoto).not.toHaveBeenCalled();
});

test('an unknown or uncertain grant offers a read-only retry, never a guessed toggle', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  render(<AppShell />); await openProfile('alice');
  expect(screen.queryByText('Allow messages from alice')).toBeNull();
  expect(screen.queryByText('Stop allowing messages')).toBeNull();
  await tap(screen.getByText('Check again'));
  save.mockRejectedValueOnce(new Error('lost response'));
  await tap(screen.getByText('Allow messages from alice'));
  expect(screen.queryByText('Stop allowing messages')).toBeNull();
  read.mockResolvedValueOnce(true); // The write reached the server, but the response was lost.
  await tap(screen.getByText('Check again'));
  expect(screen.getByText('Can message you')).toBeTruthy();
  expect(screen.getByText('Stop allowing messages')).toBeTruthy();
  expect(save.mock.calls).toEqual([['alice-id', true]]);
  await tap(screen.getByText('Stop allowing messages'));
  expect(save).toHaveBeenLastCalledWith('alice-id', false);
});

test.each(['load', 'save'])('a late profile %s cannot update the next contact', async action => {
  let finish!: () => void;
  if (action === 'load') read.mockImplementationOnce(() => new Promise(r => { finish = () => r(true); }));
  else save.mockImplementationOnce(() => new Promise(r => { finish = r; }));
  render(<AppShell />); await openProfile('alice');
  if (action === 'save') await tap(screen.getByText('Allow messages from alice'));
  await tap(screen.getByText('Close'));
  await tap(screen.getByLabelText('Back to chats'));
  await openProfile('bobby');
  await act(async () => finish());
  expect(screen.getByText('Allow messages from bobby')).toBeTruthy();
  expect(screen.queryByText('Stop allowing messages')).toBeNull();
  expect(read.mock.calls.map(([peer]) => peer)).toEqual(['alice-id', 'bobby-id']);
});
test('denied sends explain the recipient action in chat and in the photo retry alert, and expose Request to message in profile', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'one', text: 'hello', timestamp: 1, isSent: true, failed: true, failureReason: 'deliveryDenied' },
    { id: 'two', text: 'Photo', timestamp: 2, isSent: true, photo: { state: 'permissionRequired', transfer: 'attempt' } },
  ]);
  jest.mocked(Messenger.retryMessage).mockRejectedValue(new DeliveryDeniedError());
  jest.mocked(Messenger.sendPhoto).mockRejectedValue(new DeliveryDeniedError());
  jest.mocked(pickChatPhoto).mockResolvedValue('jpeg');
  render(<AppShell />); await openProfile('alice');
  expect(screen.getByRole('button', { name: 'Request to message' })).toBeTruthy();
  await tap(screen.getByText('Close'));
  expect(screen.getAllByText(/ask .*allow delivery/i)).toHaveLength(2);
  await tap(screen.getByLabelText(/^Sent photo, .*Delivery not allowed$/));
  await tap(screen.getByLabelText('Choose a photo'));
  await tap(screen.getByLabelText('Send photo'));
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

test('requesting to send is hidden until deliveryDenied, stays independent of inbound permission, and does not send the draft', async () => {
  read.mockResolvedValue(true);
  // Non-403 failures (e.g. inboxFull) must NOT reveal Request to message.
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'full-1', text: 'full inbox', timestamp: 1, isSent: true, failed: true, failureReason: 'inboxFull' },
  ]);
  render(<AppShell />); await openProfile('alice');
  expect(screen.queryByText('Request to message')).toBeNull();
  await tap(screen.getByText('Close'));

  // Shown once a sent message failed with deliveryDenied (403).
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'denied-1', text: 'first try', timestamp: 1, isSent: true, failed: true, failureReason: 'deliveryDenied' },
  ]);
  await tap(screen.getByLabelText('Back to chats'));
  await openProfile('alice');
  await tap(screen.getByText('Close'));
  fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'not a request payload');
  await tap(screen.getByLabelText('View profile for alice'));
  expect(Messenger.requestDelivery).not.toHaveBeenCalled();
  await tap(screen.getByText('Request to message'));
  expect(Messenger.requestDelivery).toHaveBeenCalledWith('alice-id');
  expect(screen.getByText(/waiting for alice to accept before you can send messages/i)).toBeTruthy();
  expect(save).not.toHaveBeenCalled(); expect(Messenger.sendText).not.toHaveBeenCalled();
  expect(Messenger.sendPhoto).not.toHaveBeenCalled();
  await tap(screen.getByText('Close'));
  expect(screen.getByDisplayValue('not a request payload')).toBeTruthy();
});

test('unsupported relay offers neither outbound request nor a guessed grant toggle', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'denied-1', text: 'first try', timestamp: 1, isSent: true, failed: true, failureReason: 'deliveryDenied' },
  ]);
  jest.mocked(Messenger.getInboxProtection).mockRejectedValue(new ApiError(405, 'Not supported'));
  render(<AppShell />); await openProfile('alice');
  expect(screen.getByText(/relay does not support/i)).toBeTruthy();
  expect(screen.queryByText('Allow messages from alice')).toBeNull();
  expect(screen.queryByText('Request to message')).toBeNull();
});
test('rate-limited requests do not claim approval, send content or grant the reverse direction', async () => {
  jest.mocked(Messenger.getMessages).mockResolvedValue([
    { id: 'denied-1', text: 'first try', timestamp: 1, isSent: true, failed: true, failureReason: 'deliveryDenied' },
  ]);
  jest.mocked(Messenger.requestDelivery).mockRejectedValue(new ApiError(429, 'Rate limited'));
  render(<AppShell />); await openProfile('alice');
  await tap(screen.getByText('Request to message'));
  expect(screen.getByText(/request limit reached/i)).toBeTruthy();
  expect(screen.queryByText(/request sent/i)).toBeNull();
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
  expect(screen.getByText(/inbox protection is off\. stopping messages here/i)).toBeTruthy();
  expect(screen.queryByText('Cannot message you')).toBeNull();
});

test('blocking from Contact Info flips to Unblock, shows subtle in-chat banner, and unblocking from banner or Settings never auto-grants delivery', async () => {
  const blocked: { senderId: string; username: string }[] = [];
  jest.mocked(Messenger.getBlockedContacts).mockImplementation(async () => [...blocked]);
  jest.mocked(Messenger.blockDeliveryRequest).mockImplementation(async (id: string) => {
    blocked.push({ senderId: id, username: 'alice' });
  });
  jest.mocked(Messenger.unblockContact).mockImplementation(async (id: string) => {
    const idx = blocked.findIndex((entry) => entry.senderId === id);
    if (idx >= 0) blocked.splice(idx, 1);
  });

  render(<AppShell />);
  await openProfile('alice');
  expect(screen.getByText('Allow messages from alice')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Block alice' })).toBeTruthy();

  await tap(screen.getByRole('button', { name: 'Block alice' }));
  expect(screen.getByRole('header', { name: 'Block alice?' })).toBeTruthy();
  expect(screen.getByText(/future contact requests/i)).toBeTruthy();
  expect(screen.getByText(/stays on this device/i)).toBeTruthy();
  expect(screen.getByText(/Settings → Blocked contacts/i)).toBeTruthy();
  expect(Messenger.blockDeliveryRequest).not.toHaveBeenCalled();

  await tap(screen.getByRole('button', { name: 'Block' }));
  expect(Messenger.blockDeliveryRequest).toHaveBeenCalledWith('alice-id');
  expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();
  expect(screen.queryByText('Allow messages from alice')).toBeNull();
  expect(screen.queryByText('Stop allowing messages')).toBeNull();
  expect(screen.queryByText('Request to message')).toBeNull();
  expect(screen.queryByText('Can message you')).toBeNull();
  expect(screen.queryByText('Cannot message you')).toBeNull();
  expect(screen.queryByText('Blocked')).toBeNull();
  expect(screen.getByRole('button', { name: 'Unblock alice' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Block alice' })).toBeNull();

  // Closing Contact Info reveals the subtle in-chat blocked banner.
  await tap(screen.getByText('Close'));
  expect(screen.getByTestId('chat-blocked-banner')).toBeTruthy();
  expect(screen.getByText(/You blocked alice/i)).toBeTruthy();

  // Unblocking from the in-chat banner requires confirmation and does not auto-grant delivery.
  await tap(screen.getByTestId('chat-blocked-banner-unblock'));
  expect(screen.getByRole('header', { name: 'Unblock alice?' })).toBeTruthy();
  expect(screen.getByText(/still needs your permission to message a protected inbox/i)).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Unblock' }));
  expect(Messenger.unblockContact).toHaveBeenCalledWith('alice-id');
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();

  // Block again and unblock from Settings -> Blocked contacts.
  await tap(screen.getByLabelText('View profile for alice'));
  expect(screen.queryByText('Blocked — unblock to manage messaging permissions.')).toBeNull();
  expect(screen.getByText('Allow messages from alice')).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Block alice' }));
  await tap(screen.getByRole('button', { name: 'Block' }));
  await tap(screen.getByText('Close'));
  await tap(screen.getByLabelText('Back to chats'));
  await tap(screen.getByLabelText('Settings'));
  expect(await screen.findByText('@alice')).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Unblock @alice' }));
  expect(screen.getByRole('header', { name: 'Unblock @alice?' })).toBeTruthy();
  await tap(screen.getByRole('button', { name: 'Unblock' }));
  expect(Messenger.unblockContact).toHaveBeenLastCalledWith('alice-id');
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByText('@alice')).toBeNull();
  expect(screen.getByText('No blocked contacts')).toBeTruthy();
});

test('opening Contact Info for an already blocked contact hides delivery permission controls until unblocked', async () => {
  const blocked: { senderId: string; username: string }[] = [{ senderId: 'alice-id', username: 'alice' }];
  jest.mocked(Messenger.getBlockedContacts).mockImplementation(async () => [...blocked]);
  jest.mocked(Messenger.unblockContact).mockImplementation(async (id: string) => {
    const idx = blocked.findIndex((entry) => entry.senderId === id);
    if (idx >= 0) blocked.splice(idx, 1);
  });

  render(<AppShell />);
  await openProfile('alice');
  expect(screen.getByText('Blocked — unblock to manage messaging permissions.')).toBeTruthy();
  expect(screen.queryByText('Allow messages from alice')).toBeNull();
  expect(screen.queryByText('Stop allowing messages')).toBeNull();
  expect(screen.queryByText('Request to message')).toBeNull();
  expect(screen.queryByText('Can message you')).toBeNull();
  expect(screen.queryByText('Cannot message you')).toBeNull();
  expect(screen.queryByText('Blocked')).toBeNull();
  expect(read).not.toHaveBeenCalled();

  await tap(screen.getByRole('button', { name: 'Unblock alice' }));
  await tap(screen.getByRole('button', { name: 'Unblock' }));
  expect(Messenger.unblockContact).toHaveBeenCalledWith('alice-id');
  expect(save).not.toHaveBeenCalled();
  expect(screen.queryByText('Blocked — unblock to manage messaging permissions.')).toBeNull();
  expect(screen.getByText('Allow messages from alice')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Block alice' })).toBeTruthy();
  expect(read).toHaveBeenCalledWith('alice-id');
});

test.each([404, 405, 501])('older relays returning HTTP %i degrade blocking controls gracefully in ChatView and SettingsView', async (status) => {
  jest.mocked(Messenger.getBlockedContacts).mockRejectedValue(new ApiError(status, 'Unsupported'));
  render(<AppShell />);
  await openProfile('alice');
  expect(screen.getByText('Blocking is not available on this relay.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Block alice' })).toBeNull();
  expect(screen.queryByTestId('chat-blocked-banner')).toBeNull();

  await tap(screen.getByText('Close'));
  await tap(screen.getByLabelText('Back to chats'));
  await tap(screen.getByLabelText('Settings'));
  expect(await screen.findByText('Blocked contacts are not available on this relay.')).toBeTruthy();
});

const flatStyle = (s: unknown): Record<string, unknown> =>
  [s].flat(Infinity).filter(Boolean).reduce<Record<string, unknown>>(
    (acc, item) => ({ ...acc, ...(item as Record<string, unknown>) }),
    {},
  );

describe('DeliveryGrantControl stability, refs, and accessibility', () => {
  test('parallelizes initial protection and grant GETs via Promise.all', async () => {
    let resolveProtection!: (v: boolean) => void;
    let resolveGrant!: (v: boolean) => void;
    const onReadProtection = jest.fn(() => new Promise<boolean>((resolve) => { resolveProtection = resolve; }));
    const onReadGrant = jest.fn(() => new Promise<boolean>((resolve) => { resolveGrant = resolve; }));

    render(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        onReadProtection={onReadProtection}
        onReadGrant={onReadGrant}
        onSetGrant={async () => {}}
        onRequestDelivery={async () => {}}
      />,
    );

    // Both GETs start immediately without waiting for the first to settle.
    expect(onReadProtection).toHaveBeenCalledTimes(1);
    expect(onReadGrant).toHaveBeenCalledTimes(1);
    expect(onReadGrant).toHaveBeenCalledWith('alice-id');

    await act(async () => {
      resolveProtection(true);
      resolveGrant(true);
    });
    expect(screen.getByText('Can message you')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop allowing messages' })).toBeTruthy();
  });

  test('keeps buttons mounted without 0ms dimming, uses neutral secondary on Stop allowing messages, and never swaps Request to message label', async () => {
    let finishSave!: () => void;
    let finishRequest!: () => void;
    const onSetGrant = jest.fn(() => new Promise<void>((resolve) => { finishSave = resolve; }));
    const onRequestDelivery = jest.fn(() => new Promise<void>((resolve) => { finishRequest = resolve; }));

    render(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        showRequestPermission
        onReadProtection={async () => true}
        onReadGrant={async () => false}
        onSetGrant={onSetGrant}
        onRequestDelivery={onRequestDelivery}
      />,
    );

    const allowBtn = () => screen.getByRole('button', { name: 'Allow messages from Alice' });
    const requestBtn = () => screen.getByRole('button', { name: 'Request to message' });
    await screen.findByText('Allow messages from Alice');

    const innerContainer = (btn: ReturnType<typeof allowBtn>) => btn.children[0] as ReturnType<typeof allowBtn>;
    expect(flatStyle(innerContainer(allowBtn()).props.style).minHeight).toBe(48);
    expect(flatStyle(innerContainer(requestBtn()).props.style).minHeight).toBe(48);

    // While saving grant: BOTH buttons stay mounted with no 0ms opacity dimming.
    fireEvent.press(allowBtn());
    expect(onSetGrant).toHaveBeenCalledWith('alice-id', true);
    expect(allowBtn().props.disabled).toBe(true);
    expect(allowBtn().props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(allowBtn().props['aria-busy']).toBe(true);
    expect(flatStyle(allowBtn().props.style).opacity).toBeUndefined();
    expect(requestBtn().props.disabled).toBe(true);
    expect(requestBtn().props.accessibilityState).toEqual({ disabled: true, busy: false });
    expect(requestBtn().props['aria-busy']).toBe(false);
    expect(flatStyle(requestBtn().props.style).opacity).toBeUndefined();

    await act(async () => { finishSave(); });

    expect(screen.getByText('Can message you')).toBeTruthy();
    const stopBtn = () => screen.getByRole('button', { name: 'Stop allowing messages' });
    expect(stopBtn().props.disabled).toBe(false);
    expect(stopBtn().props['aria-busy']).toBe(false);
    // Neutral secondary styling — no red on revoke.
    const stopLabelStyle = flatStyle(screen.getByText('Stop allowing messages').props.style);
    expect(stopLabelStyle.color).toBe(palettes.dark.onSurface);
    expect(stopLabelStyle.color).not.toBe(palettes.dark.error);
    expect(stopLabelStyle.color).not.toBe(palettes.dark.errorText);

    // While sending request: label stays "Request to message" (no "Requesting…" swap) and no 0ms dimming.
    fireEvent.press(requestBtn());
    expect(onRequestDelivery).toHaveBeenCalledWith('alice-id');
    expect(screen.queryByText('Requesting…')).toBeNull();
    expect(stopBtn().props.disabled).toBe(true);
    expect(stopBtn().props.accessibilityState).toEqual({ disabled: true, busy: false });
    expect(stopBtn().props['aria-busy']).toBe(false);
    expect(flatStyle(screen.getByText('Stop allowing messages').props.style).color).toBe(palettes.dark.onSurface);
    expect(requestBtn().props.disabled).toBe(true);
    expect(requestBtn().props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(requestBtn().props['aria-busy']).toBe(true);

    await act(async () => { finishRequest(); });
    expect(screen.getByText(/Request sent/i)).toBeTruthy();
    expect(stopBtn().props.disabled).toBe(false);
  });

  test('resets stale requestStatus when rechecking permission', async () => {
    const onReadGrant = jest.fn<Promise<boolean>, [string]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false);
    const onSetGrant = jest.fn().mockRejectedValueOnce(new Error('lost response'));
    const onRequestDelivery = jest.fn().mockRejectedValueOnce(new ApiError(429, 'rate limited'));

    render(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        showRequestPermission
        onReadProtection={async () => true}
        onReadGrant={onReadGrant}
        onSetGrant={onSetGrant}
        onRequestDelivery={onRequestDelivery}
      />,
    );

    await screen.findByText('Allow messages from Alice');
    await tap(screen.getByText('Request to message'));
    expect(screen.getByText('Request limit reached. Try again later.')).toBeTruthy();

    await tap(screen.getByText('Allow messages from Alice'));
    await tap(screen.getByText('Check again'));

    expect(screen.getByText('Allow messages from Alice')).toBeTruthy();
    expect(screen.queryByText('Request limit reached. Try again later.')).toBeNull();
  });

  test('keeps callback refs fresh so prop identity changes mid-request do not wedge sending', async () => {
    let finishRequest!: () => void;
    const onReadProtection = jest.fn<Promise<boolean>, []>(async () => true);
    const onReadGrant = jest.fn<Promise<boolean>, [string]>(async () => false);
    const onSetGrant = jest.fn<Promise<void>, [string, boolean]>(async () => {});
    const onRequestDelivery = jest.fn<Promise<void>, [string]>(() => new Promise<void>((resolve) => { finishRequest = resolve; }));

    const { rerender } = render(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        showRequestPermission
        onReadProtection={() => onReadProtection()}
        onReadGrant={(id) => onReadGrant(id)}
        onSetGrant={(id, allowed) => onSetGrant(id, allowed)}
        onRequestDelivery={(id) => onRequestDelivery(id)}
      />,
    );

    await screen.findByText('Request to message');
    expect(onReadGrant).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByText('Request to message'));
    expect(screen.getByRole('button', { name: 'Request to message' }).props['aria-busy']).toBe(true);

    // Parent rerenders with fresh inline callback identities while request is in flight.
    rerender(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        showRequestPermission
        onReadProtection={() => onReadProtection()}
        onReadGrant={(id) => onReadGrant(id)}
        onSetGrant={(id, allowed) => onSetGrant(id, allowed)}
        onRequestDelivery={(id) => onRequestDelivery(id)}
      />,
    );

    expect(onReadGrant).toHaveBeenCalledTimes(1);
    await act(async () => { finishRequest(); });
    expect(screen.getByText(/Request sent/i)).toBeTruthy();
  });

  test('marks errors as polite alerts with errorText token and centers wrapped status text', async () => {
    const onReadGrant = jest.fn<Promise<boolean>, [string]>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(false);
    const onRequestDelivery = jest.fn().mockRejectedValueOnce(new ApiError(429, 'rate limited'));

    render(
      <DeliveryGrantControl
        peer="alice-id"
        contactName="Alice"
        showRequestPermission
        onReadProtection={async () => true}
        onReadGrant={onReadGrant}
        onSetGrant={async () => {}}
        onRequestDelivery={onRequestDelivery}
      />,
    );

    const unknownStatus = await screen.findByText('Could not confirm messaging access.');
    expect(unknownStatus.props.accessibilityRole).toBe('alert');
    expect(unknownStatus.props.accessibilityLiveRegion).toBe('polite');
    expect(flatStyle(unknownStatus.props.style).color).toBe(palettes.dark.errorText);
    expect(flatStyle(unknownStatus.props.style).textAlign).toBe('center');

    await tap(screen.getByText('Check again'));
    const statusText = screen.getByText('Cannot message you');
    expect(flatStyle(statusText.props.style).textAlign).toBe('center');
    expect(statusText.props.accessibilityRole).toBeUndefined();

    await tap(screen.getByText('Request to message'));
    const limitedError = screen.getByText('Request limit reached. Try again later.');
    expect(limitedError.props.accessibilityRole).toBe('alert');
    expect(limitedError.props.accessibilityLiveRegion).toBe('polite');
    expect(flatStyle(limitedError.props.style).color).toBe(palettes.dark.errorText);
  });
});
