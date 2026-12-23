// Render the actual chat screens under Node, replacing only their native hosts.
jest.mock('react-native', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  type MockRow = { id?: string; uuid?: string };
  return {
    Pressable: 'Pressable', View: 'View', Text: 'Text', Image: 'Image', TextInput: 'TextInput', ActivityIndicator: 'ActivityIndicator', Switch: 'Switch',
    KeyboardAvoidingView: 'View', ScrollView: 'View', TouchableOpacity: 'TouchableOpacity',
    Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? children : null,
    FlatList: ({ data, renderItem }: { data: MockRow[]; renderItem: (row: { item: MockRow }) => React.ReactNode }) =>
      React.createElement('View', {}, data.map(item => React.createElement(React.Fragment, { key: item.id ?? item.uuid }, renderItem({ item })))),
    StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s, absoluteFill: {} },
    Platform: { OS: 'android', select: (options: { android: string }) => options.android },
    Keyboard: { addListener: () => ({ remove() {} }) }, BackHandler: { addEventListener: () => ({ remove() {} }) },
    useWindowDimensions: () => ({ width: 360, height: 800 }),
    useColorScheme: () => 'dark', AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) }, Alert: { alert: jest.fn() },
    Animated: {
      View: 'View',
      Text: 'Text',
      Value: class { setValue() {} interpolate() { return 0; } stopAnimation() {} },
      spring: () => ({ start: () => {}, stop: () => {} }),
    },
    PanResponder: { create: () => ({ panHandlers: {} }) },
  };
});
jest.mock('expo', () => ({ __esModule: true, requireNativeModule: () => ({ setProtectedAsync: async () => {} }) }));
jest.mock('expo-secure-store', () => ({ __esModule: true, getItemAsync: async () => null, setItemAsync: async () => {} }));
jest.mock('expo-system-ui', () => ({ setBackgroundColorAsync: async () => {} }));
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('expo-blur', () => ({ BlurView: 'View' }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(), getStringAsync: jest.fn(async () => '') }));
jest.mock('expo-camera', () => ({
  CameraView: 'Camera',
  Camera: {
    getCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true, expires: 'never', status: 'granted' }),
    requestCameraPermissionsAsync: async () => ({ granted: true, canAskAgain: true, expires: 'never', status: 'granted' }),
  },
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  useCameraPermissions: () => [{ granted: true }, jest.fn(async () => ({ granted: true }))],
}));
jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('../src/service/photoActions', () => ({ savePhotoToLibrary: jest.fn(), sharePhoto: jest.fn() }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'View' }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../assets/profile.jpeg', () => 1);
jest.mock('../assets/D5_icon.png', () => 1);
jest.mock('../src/views/ProfileView', () => () => null);
jest.mock('../src/views/TransferReceiveView', () => () => null);
jest.mock('../src/views/photoPicker', () => ({ pickChatPhoto: jest.fn(), PhotoAccessError: class extends Error {} }));
jest.mock('../src/service/Notifications', () => ({ pushAvailable: false }));
Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true, __DEV__: false });
