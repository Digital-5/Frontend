import { act, fireEvent, render, screen } from '@testing-library/react-native';
import TransferSendView from '../src/views/TransferSendView';
import * as Messenger from '../src/service/Messenger';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', ScrollView: 'ScrollView', TouchableOpacity: 'TouchableOpacity',
  ActivityIndicator: 'ActivityIndicator', StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
}));
jest.mock('expo-camera', () => ({ CameraView: 'Camera', useCameraPermissions: () => [{ granted: true }] }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../src/service/Messenger', () => ({
  parseTransferQr: () => 'key', describeTransferKey: async () => ({ safetyCode: '12345' }), approveTransfer: jest.fn(),
  UnreadableEnvelopes: class extends Error { readonly ids = [7, 13]; },
}));
Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });
const tap = (label: string) => act(async () => { fireEvent.press(screen.getByText(label)); });

beforeEach(async () => {
  jest.mocked(Messenger.approveTransfer).mockReset().mockRejectedValue(new Messenger.UnreadableEnvelopes([7, 13]));
  render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={jest.fn()} />);
  await tap('Scan code on new phone');
  await act(async () => { fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' }); });
  await tap('Codes match, move account');
});

test('shows the affected IDs and lets the user keep them without a second approval', async () => {
  expect(screen.getByText('Envelope IDs: 7, 13')).toBeTruthy();
  expect(screen.getByText('Discard these 2 messages and continue')).toBeTruthy();
  await tap('Cancel move');
  expect(Messenger.approveTransfer).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Scan code on new phone')).toBeTruthy();
});

test('only the discard action passes the displayed IDs', async () => {
  await tap('Retry without discarding');
  expect(jest.mocked(Messenger.approveTransfer).mock.lastCall?.[2]).toBeUndefined();
  await tap('Discard these 2 messages and continue');
  expect(jest.mocked(Messenger.approveTransfer).mock.lastCall?.[2]).toEqual([7, 13]);
});
