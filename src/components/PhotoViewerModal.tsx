import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { formatMessageTime } from '../views/messageMeta';
import { PrivacyModal } from './ScreenPrivacy';
import {
  PhotoExportError,
  PhotoPermissionError,
  savePhotoToLibrary,
  sharePhoto,
} from '../service/photoActions';

export type PhotoViewerModalProps = {
  visible: boolean;
  base64: string | null;
  label: string;
  timestamp?: number;
  onClose: () => void;
};

type ViewerContentProps = {
  base64: string;
  label: string;
  timestamp?: number;
  onClose: () => void;
};

function showAlert(text: string): void {
  if (Platform.OS === 'web') window.alert(text);
  else Alert.alert('Photo', text);
}

export function PhotoViewerModal({
  visible,
  base64,
  label,
  timestamp,
  onClose,
}: PhotoViewerModalProps) {
  if (!visible || !base64) return null;
  return <ViewerContent base64={base64} label={label} timestamp={timestamp} onClose={onClose} />;
}

function ViewerContent({ base64, label, timestamp, onClose }: ViewerContentProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const styles = useStyles();
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [saved, setSaved] = useState(false);
  const busyRef = useRef<'share' | 'save' | null>(null);
  const mounted = useRef(true);
  const activeBase64Ref = useRef(base64);
  activeBase64Ref.current = base64;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setSaved(false);
  }, [base64]);

  const requestClose = () => {
    if (busy === 'save' || busyRef.current === 'save') return;
    onClose();
  };

  const handleShare = async () => {
    if (busyRef.current !== null) return;
    busyRef.current = 'share';
    setBusy('share');
    try {
      await sharePhoto(base64);
    } catch (e) {
      if (mounted.current) {
        const message = e instanceof PhotoPermissionError || e instanceof PhotoExportError
          ? e.message
          : 'Could not share this photo. Please try again.';
        showAlert(message);
      }
    } finally {
      busyRef.current = null;
      if (mounted.current) setBusy(null);
    }
  };

  const handleSave = async () => {
    if (busyRef.current !== null) return;
    const target = base64;
    busyRef.current = 'save';
    setBusy('save');
    try {
      await savePhotoToLibrary(target);
      if (mounted.current && activeBase64Ref.current === target) setSaved(true);
    } catch (e) {
      if (mounted.current) {
        const message = e instanceof PhotoPermissionError || e instanceof PhotoExportError
          ? e.message
          : 'Could not save this photo. Please try again.';
        showAlert(message);
      }
    } finally {
      busyRef.current = null;
      if (mounted.current) setBusy(null);
    }
  };

  const closingDisabled = busy === 'save';
  const imageHeight = Math.max(height - insets.top - insets.bottom - 140, 200);

  return (
    <PrivacyModal visible transparent animationType="fade" statusBarTranslucent onRequestClose={requestClose}>
      <View style={styles.backdrop} accessibilityViewIsModal onAccessibilityEscape={requestClose}>
        <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
          <View style={styles.titleBlock}>
            <Text style={styles.title} numberOfLines={1}>{label}</Text>
            {timestamp !== undefined ? (
              <Text style={styles.subtitle}>{formatMessageTime(timestamp)}</Text>
            ) : null}
          </View>
          <Pressable
            accessibilityLabel="Close photo"
            accessibilityRole="button"
            accessibilityState={{ disabled: closingDisabled }}
            disabled={closingDisabled}
            onPress={requestClose}
            style={[styles.closeButton, closingDisabled && styles.actionDisabled]}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </Pressable>
        </View>

        <ScrollView
          style={styles.viewport}
          contentContainerStyle={styles.viewportContent}
          maximumZoomScale={4}
          minimumZoomScale={1}
          centerContent
          bouncesZoom
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
        >
          <Image
            source={{ uri: `data:image/jpeg;base64,${base64}` }}
            resizeMode="contain"
            style={{ width, height: imageHeight }}
            accessible
            accessibilityLabel={label}
          />
        </ScrollView>

        <View style={[styles.actions, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable
            accessibilityLabel="Share photo"
            accessibilityRole="button"
            accessibilityState={{ busy: busy === 'share', disabled: !!busy }}
            disabled={busy !== null}
            onPress={() => void handleShare()}
            style={[styles.actionButton, busy !== null && styles.actionDisabled]}
          >
            <Ionicons name="share-outline" size={20} color="#FFFFFF" />
            <Text style={styles.actionLabel}>Share</Text>
          </Pressable>
          <Pressable
            accessibilityLabel={saved ? 'Photo saved' : 'Save photo'}
            accessibilityRole="button"
            accessibilityState={{ busy: busy === 'save', disabled: !!busy }}
            disabled={busy !== null}
            onPress={() => void handleSave()}
            style={[styles.actionButton, busy !== null && styles.actionDisabled]}
          >
            <Ionicons name={saved ? 'checkmark-outline' : 'download-outline'} size={20} color="#FFFFFF" />
            <Text style={styles.actionLabel}>{saved ? 'Saved' : 'Save'}</Text>
          </Pressable>
        </View>
      </View>
    </PrivacyModal>
  );
}

const useStyles = themedStyles(() => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.96)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 16,
    fontFamily: LucidFonts.interSemiBold,
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 12,
    fontFamily: LucidFonts.interRegular,
    color: 'rgba(255, 255, 255, 0.72)',
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  viewport: {
    flex: 1,
  },
  viewportContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: 12,
    gap: 16,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minWidth: 128,
    minHeight: 44,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  actionDisabled: {
    opacity: 0.5,
  },
  actionLabel: {
    fontSize: 15,
    fontFamily: LucidFonts.interSemiBold,
    color: '#FFFFFF',
  },
}));
