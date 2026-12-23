import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Platform,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  ScrollView,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { parseContactQr } from '../service/contactQr';

const DECORATIVE_ICON_PROPS = {
  accessible: false,
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
};

type AddChatViewProps = {
  onClose: () => void;
  onAdd: (_username: string) => Promise<void>;
  ownUsername?: string;
  onBusyChange?: (_busy: boolean) => void;
  dismissRef?: { current: (() => void) | null };
};

export default function AddChatView({ onClose, onAdd, ownUsername, onBusyChange, dismissRef }: AddChatViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);
  const scanBusyRef = useRef(false);
  const scanningStateRef = useRef(false);
  scanningStateRef.current = scanning;
  const nativeScan = useRef<{ remove: () => void } | null>(null);
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const normalized = username.trim().toLowerCase();
  const valid = /^[a-z0-9]{4,30}$/.test(normalized);

  const handleBackRequest = () => {
    if (busyRef.current) return;
    if (scanningStateRef.current) {
      setScanning(false);
      return;
    }
    onClose();
  };

  const handleBackRequestRef = useRef(handleBackRequest);
  handleBackRequestRef.current = handleBackRequest;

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
      nativeScan.current = null;
      busyRef.current = false;
      onBusyChangeRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    if (!dismissRef) return;
    const invoke = () => handleBackRequestRef.current();
    dismissRef.current = invoke;
    return () => {
      if (dismissRef.current === invoke) dismissRef.current = null;
    };
  }, [dismissRef]);

  const handleCreateNewChat = async () => {
    if (busyRef.current) return;
    if (!normalized) {
      setError('Enter a username (4–30 letters and numbers).');
      return;
    }
    if (!valid) {
      setError('Usernames must be 4–30 letters and numbers without @.');
      return;
    }
    if (ownUsername && normalized === ownUsername.trim().toLowerCase()) {
      setError('You cannot start a chat with yourself.');
      return;
    }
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
    setUsername(parsed.username);
    updateBusy(true);
    try {
      await onAdd(parsed.username);
    } catch (e) {
      if (mounted.current) {
        setUsername(parsed.username);
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      updateBusy(false);
    }
  };

  const startScan = async () => {
    if (busyRef.current || scanBusyRef.current) return;
    scanBusyRef.current = true;
    setError('');
    scanned.current = false;
    try {
      if (CameraView.isModernBarcodeScannerAvailable) {
        nativeScan.current?.remove();
        nativeScan.current = null;
        nativeScan.current = CameraView.onModernBarcodeScanned(({ data }) => {
          nativeScan.current?.remove();
          nativeScan.current = null;
          void CameraView.dismissScanner().catch(() => undefined);
          void onScanned(data, true);
        });
        try {
          await CameraView.launchScanner({ barcodeTypes: ['qr'] });
        } catch {
          nativeScan.current?.remove();
          nativeScan.current = null;
          if (mounted.current) {
            setError('Could not open the QR scanner. Try again or enter the username manually.');
          }
        }
        return;
      }
      let granted = Boolean(permission?.granted);
      if (!granted) {
        try {
          granted = Boolean((await requestPermission())?.granted);
        } catch {
          if (mounted.current) {
            setError('Could not request camera access. Try again or enter the username manually.');
          }
          return;
        }
      }
      if (!mounted.current || busyRef.current) return;
      if (!granted) {
        setError('Camera access was denied. Allow camera access in device settings or enter the username manually.');
        return;
      }
      setScanning(true);
    } finally {
      scanBusyRef.current = false;
    }
  };

  const cameraHeight = Math.min(300, Math.max(160, Math.round(height / 2)));

  return (
    <KeyboardAvoidingView
      testID="add-chat-container"
      accessibilityViewIsModal
      onAccessibilityEscape={handleBackRequest}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { paddingTop: Platform.OS === 'ios' ? 16 : insets.top + 8 }]}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>New Chat</Text>
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel="Close"
          accessibilityState={{ disabled: busy }}
          style={styles.closeButton}
          onPress={onClose}
          activeOpacity={0.7}
          disabled={busy}
        >
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
        </TouchableOpacity>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 24 }]}
      >
        {scanning ? (
          <View style={styles.scannerContainer}>
            <Text style={styles.scanHint}>Point the camera at your friend's D5 QR code.</Text>
            <View style={[styles.cameraFrame, { height: cameraHeight }]}>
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
              accessible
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
                accessibilityLabel="Username"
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
            {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
            <TouchableOpacity
              testID="add-chat-submit"
              accessible
              accessibilityRole="button"
              accessibilityState={{ disabled: busy, busy }}
              style={styles.submitButton}
              onPress={() => void handleCreateNewChat()}
              disabled={busy}
              activeOpacity={0.7}
            >
              <Text style={styles.submitButtonText}>{busy ? 'Finding username...' : 'Start chat'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="add-chat-scan-qr"
              accessible
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              style={styles.scanButton}
              onPress={() => void startScan()}
              disabled={busy}
              activeOpacity={0.7}
            >
              <Ionicons
                name="qr-code-outline"
                size={20}
                color={busy ? LucidColors.onSurfaceVariant : LucidColors.onSurface}
                {...DECORATIVE_ICON_PROPS}
              />
              <Text style={[styles.userName, busy && styles.busySecondaryText]}>Scan QR code</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  scrollContent: {
    flexGrow: 1,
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
    minWidth: 44,
    minHeight: 44,
    width: 44,
    height: 44,
    borderRadius: 22,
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
    borderColor: LucidColors.outline,
    paddingHorizontal: 16,
    minHeight: 48,
    marginHorizontal: 20,
    marginBottom: 16,
  },
  searchIcon: {
    marginRight: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 44,
    minHeight: 44,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 48,
    marginHorizontal: 20,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: LucidColors.actionGradientStart,
  },
  submitButtonText: {
    fontSize: 16,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onAction,
  },
  busySecondaryText: {
    color: LucidColors.onSurfaceVariant,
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
    minWidth: 44,
    minHeight: 48,
    marginHorizontal: 20,
    marginTop: 10,
    paddingHorizontal: 16,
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
    height: '75%',
    aspectRatio: 1,
    maxWidth: 190,
    maxHeight: 190,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.7)',
  },
  cancelButton: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 48,
    paddingHorizontal: 16,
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
