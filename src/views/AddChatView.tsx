import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Platform,
  StyleSheet,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { parseContactQr } from '../service/contactQr';

type AddChatViewProps = {
  onClose: () => void;
  onAdd: (_username: string) => Promise<void>;
  ownUsername?: string;
  onBusyChange?: (_busy: boolean) => void;
};

export default function AddChatView({ onClose, onAdd, ownUsername, onBusyChange }: AddChatViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);
  const nativeScan = useRef<{ remove: () => void } | null>(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const normalized = username.trim().toLowerCase();
  const valid = /^[a-z0-9]{4,30}$/.test(normalized);

  const updateBusy = (next: boolean) => {
    if (mounted.current) setBusy(next);
    if (busyRef.current !== next) {
      busyRef.current = next;
      onBusyChangeRef.current?.(next);
    }
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      nativeScan.current?.remove();
      busyRef.current = false;
      onBusyChangeRef.current?.(false);
    };
  }, []);

  const handleCreateNewChat = async () => {
    if (!valid || busyRef.current) return;
    setError('');
    updateBusy(true);
    try {
      await onAdd(normalized);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      updateBusy(false);
    }
  };

  const onScanned = async (data: string, _final = false) => {
    if (busyRef.current || scanned.current) return;
    scanned.current = true;
    setScanning(false);

    const parsed = parseContactQr(data);
    if (!parsed) {
      setError('That QR code is not a D5 contact code.');
      return;
    }

    if (ownUsername && parsed.username === ownUsername.trim().toLowerCase()) {
      setError('You cannot start a chat with yourself.');
      return;
    }

    setError('');
    updateBusy(true);
    try {
      await onAdd(parsed.username);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      updateBusy(false);
    }
  };

  const startScan = async () => {
    if (busyRef.current) return;
    setError('');
    scanned.current = false;
    if (CameraView.isModernBarcodeScannerAvailable) {
      nativeScan.current?.remove();
      nativeScan.current = CameraView.onModernBarcodeScanned(({ data }) => {
        nativeScan.current?.remove();
        nativeScan.current = null;
        void CameraView.dismissScanner().catch(() => undefined);
        void onScanned(data, true);
      });
      try {
        await CameraView.launchScanner({ barcodeTypes: ['qr'] });
        return;
      } catch {
        nativeScan.current?.remove();
        nativeScan.current = null;
      }
    }
    const granted = permission?.granted || (await requestPermission()).granted;
    if (!mounted.current || busyRef.current) return;
    if (!granted) {
      setError('Camera access was denied. Allow camera access in device settings or enter the username manually.');
      return;
    }
    setScanning(true);
  };

  return (
    <View
      testID="add-chat-container"
      style={[styles.container, { paddingTop: Platform.OS === 'ios' ? 16 : insets.top + 8 }]}
    >
      <View style={styles.header}>
        <Text style={styles.title}>New Chat</Text>
        <TouchableOpacity accessibilityLabel="Close" style={styles.closeButton} onPress={onClose} activeOpacity={0.7} disabled={busy}>
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      </View>

      {scanning ? (
        <View style={styles.scannerContainer}>
          <Text style={styles.scanHint}>Point the camera at your friend's D5 QR code.</Text>
          <View style={styles.cameraFrame}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => void onScanned(data, false)}
            />
            <View pointerEvents="none" style={styles.cameraMarker} />
          </View>
          <TouchableOpacity
            testID="add-chat-scan-cancel"
            accessibilityRole="button"
            style={styles.cancelButton}
            onPress={() => setScanning(false)}
            activeOpacity={0.7}
          >
            <Text style={styles.userName}>Cancel</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <>
          <View style={styles.searchContainer}>
            <TextInput
              keyboardAppearance={mode}
              testID="add-chat-username"
              style={styles.searchInput}
              placeholder="Username"
              value={username}
              onChangeText={(value) => {
                setUsername(value);
                setError('');
              }}
              editable={!busy}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              onSubmitEditing={() => void handleCreateNewChat()}
              placeholderTextColor={LucidColors.onSurfaceVariant}
            />
          </View>
          {!!error && <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
          <TouchableOpacity
            testID="add-chat-submit"
            style={[styles.userItem, { justifyContent: 'center', opacity: valid && !busy ? 1 : 0.4 }]}
            onPress={() => void handleCreateNewChat()}
            disabled={!valid || busy}
            activeOpacity={0.7}
          >
            <Text style={styles.userName}>{busy ? 'Finding username...' : 'Start chat'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="add-chat-scan-qr"
            accessibilityRole="button"
            style={[styles.scanButton, busy && { opacity: 0.4 }]}
            onPress={() => void startScan()}
            disabled={busy}
            activeOpacity={0.7}
          >
            <Ionicons name="qr-code-outline" size={20} color={LucidColors.onSurface} />
            <Text style={styles.userName}>Scan QR code</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}
const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 20,
  },
  title: {
    fontSize: 28,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
    letterSpacing: -0.5,
  },
  closeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: LucidColors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: LucidColors.surfaceContainerLowest,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.15)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginHorizontal: 20,
    marginBottom: 16,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  userItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 12,
    gap: 14,
    borderRadius: 16,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
  },
  userName: {
    fontSize: 16,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onSurface,
  },
  error: { marginHorizontal: 24, marginBottom: 12, color: LucidColors.errorText },
  scanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginHorizontal: 20,
    marginTop: 8,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  scannerContainer: {
    flex: 1,
    paddingHorizontal: 20,
    gap: 16,
  },
  scanHint: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
  cameraFrame: {
    height: 300,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraMarker: {
    width: 190,
    height: 190,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.7)',
  },
  cancelButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 40,
  },
  emptyText: {
    fontSize: 18,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
  },
  emptySubtext: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurfaceVariant,
    textAlign: 'center',
  },
}));
