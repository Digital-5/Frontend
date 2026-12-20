import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { palettes } from '../src/theme/lucidColors';
import { Alert } from 'react-native';
import { ApiError } from '../src/service/api';
import { DeliveryDeniedError } from '../src/service/DeliveryDenied';
import { pickChatPhoto } from '../src/views/photoPicker';
import AppShell from '../src/views/AppShell';
import * as Messenger from '../src/service/Messenger';

// This project runs Jest in Node: replace native host views, not chat UI or hooks.
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Pressable: 'Pressable', View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator',
    KeyboardAvoidingView: 'View', ScrollView: 'View', Modal: ({ visible, children }: any) => visible ? children : null, TouchableOpacity: 'TouchableOpacity',
    FlatList: ({ data, renderItem }: any) => React.createElement('View', {}, data.map((item: any) =>
      React.createElement(React.Fragment, { key: item.id ?? item.uuid }, renderItem({ item })))),
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s }, Platform: { OS: 'android', select: (options: { android: string }) => options.android },
    Keyboard: { addListener: () => ({ remove() {} }) }, BackHandler: { addEventListener: () => ({ remove() {} }) },
    useColorScheme: () => 'dark', AppState: { addEventListener: () => ({ remove() {} }) }, Alert: { alert: jest.fn() },
  };
});
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: async () => {} }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/components', () => ({ Icon: 'Icon', SafetyNumber: jest.requireActual('../src/components/SafetyNumber').default, ChatHeader: jest.requireActual('../src/components/ChatHeader').default }));
jest.mock('../assets/profile.jpeg', () => 1);
jest.mock('../src/views/SignupView', () => () => null);
jest.mock('../src/views/TransferSendView', () => () => null);
jest.mock('../src/views/TransferReceiveView', () => () => null);
jest.mock('../src/service/AppStats', () => ({ getAppStats: () => ({}) }));
jest.mock('../src/service/crashLog', () => ({ loadCrashReport: async () => '' }));
jest.mock('../src/service/api', () => ({ ...jest.requireActual('../src/service/api'), checkServer: async () => ({ state: 'Online', checkedAt: 1, durationMs: 1 }) }));
jest.mock('../src/views/photoPicker', () => ({ pickChatPhoto: jest.fn(), PhotoAccessError: class extends Error {} }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test', loadApiUrl: async () => {}, loadThemePreference: async () => 'light', POLL_INTERVAL_MS: 60000 }));
jest.mock('../src/service/Notifications', () => ({ pushAvailable: false }));
jest.mock('../src/service/Messenger', () => ({
  confirmIdentity: jest.fn(), getOwnSafetyNumber: async () => 'own-code', getAccount: async () => ({ userId: 'me' }), getContacts: async () => [], getProfile: async () => ({ displayName: '', status: '' }),
  getMessages: jest.fn(), getPhotoData: async () => null, sendPhoto: jest.fn(), retryMessage: jest.fn(), sendText: jest.fn(), subscribe: () => () => {}, markRead: async () => {},
  pollMessages: async () => 0, replenishPreKeys: async () => {},
  getInboxProtection: jest.fn(), enableInboxProtection: jest.fn(), getDeliveryRequests: jest.fn(), requestDelivery: jest.fn(), declineDeliveryRequest: jest.fn(), blockDeliveryRequest: jest.fn(), startChat: jest.fn(), getDeliveryGrant: jest.fn(), setDeliveryGrant: jest.fn(),
}));
Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true, __DEV__: false });
const tap = (node: ReturnType<typeof screen.getByText>) => act(async () => { fireEvent.press(node); });
async function add(name: string, empty = true) {
  await tap(await screen.findByLabelText('New chat'));
  fireEvent.changeText(screen.getByTestId('add-chat-username'), name);
  await tap(screen.getByTestId('add-chat-submit'));
  if (empty) expect(screen.getByText('No messages yet')).toBeTruthy();
  await tap(screen.getByLabelText(`View profile for ${name}`));
}
const read = jest.mocked(Messenger.getDeliveryGrant), save = jest.mocked(Messenger.setDeliveryGrant);
beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(Messenger.startChat).mockImplementation(async name => ({ name, username: name, userId: `${name}-id`,
    lastMessage: '', updatedAt: 0, unread: 0 }));
  jest.mocked(Messenger.getMessages).mockResolvedValue([]);
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(true);
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([]);
  read.mockResolvedValue(false); save.mockResolvedValue(undefined);
});

test('a recipient can explicitly allow and revoke from the profile of a newly added, empty chat', async () => {
  render(<AppShell />); await add('alice');
  expect(read).toHaveBeenCalledWith('alice-id');
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('Delivery not allowed').props.style.color).toBe(palettes.light.onSurface);
  expect(screen.getByText(/future texts and photos/i)).toBeTruthy();
  expect(screen.getByText('Request permission to send')).toBeTruthy();
  await tap(screen.getByText('Allow delivery'));
  await tap(screen.getByText('Revoke delivery'));
  expect(save.mock.calls).toEqual([['alice-id', true], ['alice-id', false]]);
  expect(screen.getByText('Allow delivery')).toBeTruthy();
});

test('opening a profile shows no known-rejected number and does not confirm or send', async () => {
  jest.mocked(Messenger.startChat).mockResolvedValue({ name: 'alice', userId: 'alice-id', lastMessage: '',
    updatedAt: 0, unread: 0, fingerprint: 'obsolete', rejectedFingerprint: 'obsolete', trustRequired: true });
  render(<AppShell />); await add('alice');
  expect(screen.queryByLabelText('Safety number obsolete')).toBeNull();
  expect(screen.getByText(/current safety number is unavailable/i)).toBeTruthy();
  expect(Messenger.confirmIdentity).not.toHaveBeenCalled();
  expect(Messenger.sendText).not.toHaveBeenCalled(); expect(Messenger.sendPhoto).not.toHaveBeenCalled();
});

test('an unknown or uncertain grant offers a read-only retry, never a guessed toggle', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  render(<AppShell />); await add('alice');
  expect(screen.queryByText('Allow delivery')).toBeNull();
  expect(screen.queryByText('Revoke delivery')).toBeNull();
  await tap(screen.getByText('Check permission again'));
  save.mockRejectedValueOnce(new Error('lost response'));
  await tap(screen.getByText('Allow delivery'));
  expect(screen.queryByText('Revoke delivery')).toBeNull();
  read.mockResolvedValueOnce(true); // The write reached the server, but the response was lost.
  await tap(screen.getByText('Check permission again'));
  expect(screen.getByText('Revoke delivery')).toBeTruthy();
  expect(save).toHaveBeenCalledTimes(1);
});

test.each(['load', 'save'])('a late profile %s cannot update the next contact', async action => {
  let finish!: () => void;
  if (action === 'load') read.mockImplementationOnce(() => new Promise(r => { finish = () => r(true); }));
  else save.mockImplementationOnce(() => new Promise(r => { finish = r; }));
  render(<AppShell />); await add('alice');
  if (action === 'save') await tap(screen.getByText('Allow delivery'));
  await tap(screen.getByText('Close'));
  await tap(screen.getByLabelText('Back to chats'));
  await add('bobby');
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
  render(<AppShell />); await add('alice', false); await tap(screen.getByText('Close'));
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

test('protection is explicit and one-way; reopening Settings reads the relay, never disables it', async () => {
  const get = jest.mocked(Messenger.getInboxProtection);
  get.mockResolvedValue(false);
  jest.mocked(Messenger.enableInboxProtection).mockImplementation(async () => { get.mockResolvedValue(true); });
  await settings();
  expect(Messenger.enableInboxProtection).not.toHaveBeenCalled();
  await tap(screen.getByText('Enable inbox protection'));
  expect(screen.getByText('Inbox protection is on')).toBeTruthy();
  await tap(screen.getByLabelText('Back'));
  await tap(await screen.findByLabelText('Settings'));
  expect(screen.getByText('Inbox protection is on')).toBeTruthy();
  expect(screen.queryByText(/disable inbox protection|enable inbox protection/i)).toBeNull();
  expect(jest.mocked(Messenger.enableInboxProtection).mock.calls).toEqual([[]]);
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
  expect(Messenger.enableInboxProtection).toHaveBeenCalledTimes(1);
});

test.each(['Accept', 'Decline', 'Block'] as const)('%s acts only on the listed sender and refreshes pending requests', async action => {
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValueOnce([{ senderId: 's1', username: 'reader' }]);
  await settings();
  expect(screen.getByText('@reader')).toBeTruthy();
  await tap(screen.getByLabelText(`${action} request from reader`));
  expect(save.mock.calls).toEqual(action === 'Accept' ? [['s1', true]] : []);
  expect(jest.mocked(Messenger.declineDeliveryRequest).mock.calls).toEqual(action === 'Decline' ? [['s1']] : []);
  expect(jest.mocked(Messenger.blockDeliveryRequest).mock.calls).toEqual(action === 'Block' ? [['s1']] : []);
  expect(screen.queryByText('@reader')).toBeNull();
  expect(screen.getByText('No pending requests')).toBeTruthy();
});

test('requesting to send is independent of inbound permission and does not send the draft', async () => {
  read.mockResolvedValue(true);
  render(<AppShell />); await add('alice'); await tap(screen.getByText('Close'));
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
  render(<AppShell />); await add('alice');
  expect(screen.getByText(/relay does not support/i)).toBeTruthy();
  expect(screen.queryByText('Allow delivery')).toBeNull();
  expect(screen.queryByText('Request permission to send')).toBeNull();
});
test('rate-limited requests do not claim approval, send content or grant the reverse direction', async () => {
  jest.mocked(Messenger.requestDelivery).mockRejectedValue(new ApiError(429, 'Rate limited'));
  render(<AppShell />); await add('alice');
  await tap(screen.getByText('Request permission to send'));
  expect(screen.getByText(/request limit reached/i)).toBeTruthy();
  expect(screen.queryByText(/request submitted/i)).toBeNull();
  expect(save).not.toHaveBeenCalled(); expect(Messenger.sendText).not.toHaveBeenCalled();
});

test('an unsuccessful decision cannot show an empty inbox or automatically repeat a grant', async () => {
  jest.mocked(Messenger.getDeliveryRequests).mockResolvedValue([{ senderId: 's1', username: 'reader' }]);
  save.mockRejectedValueOnce(new Error('lost response'));
  await settings(); await tap(screen.getByLabelText('Accept request from reader'));
  expect(screen.queryByText('No pending requests')).toBeNull();
  expect(screen.queryByLabelText('Accept request from reader')).toBeNull();
  await tap(screen.getByText('Check inbox again'));
  expect(screen.getByLabelText('Accept request from reader')).toBeTruthy();
  expect(save).toHaveBeenCalledTimes(1);
});

test('without opt-in, a missing explicit grant is not described as a closed inbox', async () => {
  jest.mocked(Messenger.getInboxProtection).mockResolvedValue(false);
  render(<AppShell />); await add('alice');
  expect(screen.getByText(/revoking a grant alone does not prevent delivery/i)).toBeTruthy();
  expect(screen.queryByText('Delivery not allowed')).toBeNull();
});
