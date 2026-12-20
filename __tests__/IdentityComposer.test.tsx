import { fireEvent, render, screen } from '@testing-library/react-native';
import ChatView from '../src/views/ChatView';
import type { ChatMessage } from '../src/service/Messenger';

jest.mock('react-native', () => ({ View: 'View', Text: 'Text', TextInput: 'TextInput', Modal: () => null,
  TouchableOpacity: 'TouchableOpacity', KeyboardAvoidingView: 'View', ScrollView: 'View', FlatList: () => null,
  StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s }, Platform: { OS: 'android', select: (options: { android: string }) => options.android },
  Keyboard: { addListener: () => ({ remove() {} }) } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('../assets/profile.jpeg', () => 1);
jest.mock('../src/components', () => ({ ChatHeader: () => null, Icon: () => null }));
jest.mock('../src/service/config', () => ({ getApiUrl: () => 'fixture' }));
jest.mock('../src/views/photoPicker', () => ({}));
Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

test('reopening a hold restores text in the composer without offering an ordinary resend', () => {
  const onSend = jest.fn();
  const held: ChatMessage = { id: '1', text: 'held draft', timestamp: 1, isSent: true, held: true };
  const props = { loadingMessages: false, onSend, onBack: jest.fn(), peer: 'peer', onChoosePhoto: jest.fn(),
    onReadGrant: jest.fn(), onSetGrant: jest.fn(), onReadProtection: jest.fn(), onRequestDelivery: jest.fn(),
    onLoadPhoto: jest.fn(), onRename: jest.fn(), onRetry: jest.fn(), trust: { isRequired: true, isVerified: false,
      hasHeld: true, onCancelHeld: jest.fn(), onCompare: jest.fn(), onMatch: jest.fn(), onMismatch: jest.fn() } };
  render(<ChatView {...props} messages={[held]} />);
  expect(screen.getByDisplayValue('held draft')).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Send message'));
  expect(onSend).not.toHaveBeenCalled();
});