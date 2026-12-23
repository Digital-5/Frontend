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
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import QrScanner from '../components/QrScanner';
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
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scanned = useRef(false);
  const scanningStateRef = useRef(false);
  scanningStateRef.current = scanning;
  const mounted = useRef(true);
  const busyRef = useRef(false);
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const normalized = username.trim().toLowerCase();
  const valid = /^[a-z0-9]{4,30}$/.test(normalized);

  const cancelScan = () => {
    setScanning(false);
  };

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

  const validateContactQr = (data: string): string | null => {
    const parsed = parseContactQr(data);
    if (!parsed) {
      return 'That QR code is not a D5 contact code.';
    }
    if (ownUsername && parsed.username === ownUsername.trim().toLowerCase()) {
      return 'You cannot start a chat with yourself.';
    }
    return null;
  };

  const onScanned = async (data: string) => {
    if (busyRef.current || scanned.current) return;
    const parsed = parseContactQr(data);
    if (!parsed) {
      setScanning(false);
      setError('That QR code is not a D5 contact code.');
      return;
    }
    if (ownUsername && parsed.username === ownUsername.trim().toLowerCase()) {
      setScanning(false);
      setError('You cannot start a chat with yourself.');
      return;
    }

    scanned.current = true;
    setScanning(false);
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

  const startScan = () => {
    if (busyRef.current) return;
    setError('');
    scanned.current = false;
    setScanning(true);
  };

  return (
    <KeyboardAvoidingView
      testID="add-chat-container"
      accessibilityViewIsModal
      onAccessibilityEscape={handleBackRequest}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[
        styles.container,
        {
          paddingTop: Platform.OS === 'ios' ? 16 : insets.top + 8,
          paddingLeft: insets.left ?? 0,
          paddingRight: insets.right ?? 0,
        },
      ]}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.title}>{scanning ? 'Scan QR code' : 'New Chat'}</Text>
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel={scanning ? 'Close scanner' : 'Close'}
          accessibilityState={{ disabled: busy }}
          style={styles.closeButton}
          onPress={scanning ? cancelScan : onClose}
          activeOpacity={0.7}
          disabled={busy}
        >
          <Ionicons name="close" size={24} color={LucidColors.onSurfaceVariant} {...DECORATIVE_ICON_PROPS} />
        </TouchableOpacity>
      </View>

      {scanning ? (
        <View testID="add-chat-scanner-host" style={styles.scannerHost}>
          <QrScanner
            hint="Scan your friend’s D5 QR code"
            validate={validateContactQr}
            onScan={(data) => void onScanned(data)}
            onCancel={cancelScan}
            cancelTestID="add-chat-scan-cancel"
            cancelLabel="Enter username instead"
          />
        </View>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.scrollContent, { paddingBottom: (insets.bottom ?? 0) + 24 }]}
        >
          <View style={styles.content}>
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
              onPress={startScan}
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
          </View>
        </ScrollView>
      )}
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
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 4,
  },
  content: {
    width: '100%',
    maxWidth: 448,
  },
  scannerHost: {
    flex: 1,
    width: '100%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  title: {
    fontSize: 28,
    fontFamily: LucidFonts.manropeBold,
    color: LucidColors.onSurface,
    letterSpacing: -0.5,
    flexShrink: 1,
  },
  closeButton: {
    minWidth: 48,
    minHeight: 48,
    width: 48,
    height: 48,
    borderRadius: 24,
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
    marginBottom: 16,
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
  submitButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 44,
    minHeight: 48,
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
  userName: {
    fontSize: 16,
    fontFamily: LucidFonts.manropeSemiBold,
    color: LucidColors.onSurface,
  },
  error: {
    marginHorizontal: 4,
    marginBottom: 12,
    color: LucidColors.errorText,
  },
  scanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    minWidth: 44,
    minHeight: 48,
    marginTop: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
}));
