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
  caption?: string;
  onClose: () => void;
};

type ViewerContentProps = {
  base64: string;
  label: string;
  timestamp?: number;
  caption?: string;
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
  caption,
  onClose,
}: PhotoViewerModalProps) {
  if (!visible || !base64) return null;
  return <ViewerContent base64={base64} label={label} timestamp={timestamp} caption={caption} onClose={onClose} />;
}

function ViewerContent({ base64, label, timestamp, caption, onClose }: ViewerContentProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const styles = useStyles();
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [saved, setSaved] = useState(false);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);
  const activeRequestRef = useRef<{ action: 'share' | 'save'; base64: string } | null>(null);
  const mounted = useRef(true);
  const activeBase64Ref = useRef(base64);
  activeBase64Ref.current = base64;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setSaved(false);
    if (activeRequestRef.current && activeRequestRef.current.base64 !== base64) {
      activeRequestRef.current = null;
      setBusy(null);
    }
  }, [base64]);

  const requestClose = () => {
    const current = activeRequestRef.current;
    if (current?.action === 'save' && current.base64 === activeBase64Ref.current) return;
    onClose();
  };

  const handleShare = async () => {
    const current = activeRequestRef.current;
    if (current !== null && current.base64 === activeBase64Ref.current) return;
    const req = { action: 'share' as const, base64 };
    activeRequestRef.current = req;
    setBusy('share');
    try {
      await sharePhoto(req.base64);
    } catch (e) {
      if (mounted.current && activeBase64Ref.current === req.base64 && activeRequestRef.current === req) {
        const message = e instanceof PhotoPermissionError || e instanceof PhotoExportError
          ? e.message
          : 'Could not share this photo. Please try again.';
        showAlert(message);
      }
    } finally {
      if (activeRequestRef.current === req) {
        activeRequestRef.current = null;
        if (mounted.current) setBusy(null);
      }
    }
  };

  const handleSave = async () => {
    const current = activeRequestRef.current;
    if (current !== null && current.base64 === activeBase64Ref.current) return;
    const req = { action: 'save' as const, base64 };
    activeRequestRef.current = req;
    setBusy('save');
    try {
      await savePhotoToLibrary(req.base64);
      if (mounted.current && activeBase64Ref.current === req.base64 && activeRequestRef.current === req) {
        setSaved(true);
      }
    } catch (e) {
      if (mounted.current && activeBase64Ref.current === req.base64 && activeRequestRef.current === req) {
        const message = e instanceof PhotoPermissionError || e instanceof PhotoExportError
          ? e.message
          : 'Could not save this photo. Please try again.';
        showAlert(message);
      }
    } finally {
      if (activeRequestRef.current === req) {
        activeRequestRef.current = null;
        if (mounted.current) setBusy(null);
      }
    }
  };

  const activeBusy = activeRequestRef.current?.base64 === base64 ? busy : null;
  const closingDisabled = activeBusy === 'save';
  const trimmedCaption = caption?.trim();
  const fallbackHeight = Math.max(height - insets.top - insets.bottom - 140, 200);
  const imageWidth = viewportSize && viewportSize.width > 0 ? viewportSize.width : width;
  const imageHeight = viewportSize && viewportSize.height > 0 ? viewportSize.height : fallbackHeight;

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
            <Ionicons
              name="close"
              size={24}
              color="#FFFFFF"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              aria-hidden
            />
          </Pressable>
        </View>

        <ScrollView
          style={styles.viewport}
          contentContainerStyle={styles.viewportContent}
          onLayout={(e) => {
            const { width: w, height: h } = e.nativeEvent.layout;
            if (w > 0 && h > 0) {
              setViewportSize((prev) => (prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }));
            }
          }}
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
            style={{ width: imageWidth, height: imageHeight }}
            accessible
            accessibilityLabel={label}
          />
        </ScrollView>

        {trimmedCaption ? (
          <ScrollView
            style={styles.captionScroll}
            contentContainerStyle={styles.captionContent}
            bounces={false}
            showsVerticalScrollIndicator
          >
            <Text selectable style={styles.captionText}>{trimmedCaption}</Text>
          </ScrollView>
        ) : null}

        <Text accessibilityLiveRegion="polite" style={styles.liveRegion}>
          {saved ? 'Photo saved' : ''}
        </Text>

        <View style={[styles.actions, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable
            accessibilityLabel="Share photo"
            accessibilityRole="button"
            accessibilityState={{ busy: activeBusy === 'share', disabled: !!activeBusy }}
            aria-busy={activeBusy === 'share'}
            disabled={activeBusy !== null}
            onPress={() => void handleShare()}
            style={[styles.actionButton, activeBusy !== null && styles.actionDisabled]}
          >
            <Ionicons
              name="share-outline"
              size={20}
              color="#FFFFFF"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              aria-hidden
            />
            <Text style={styles.actionLabel}>Share</Text>
          </Pressable>
          <Pressable
            accessibilityLabel={saved ? 'Photo saved' : 'Save photo'}
            accessibilityRole="button"
            accessibilityState={{ busy: activeBusy === 'save', disabled: !!activeBusy }}
            aria-busy={activeBusy === 'save'}
            disabled={activeBusy !== null}
            onPress={() => void handleSave()}
            style={[styles.actionButton, activeBusy !== null && styles.actionDisabled]}
          >
            <Ionicons
              name={saved ? 'checkmark-outline' : 'download-outline'}
              size={20}
              color="#FFFFFF"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              aria-hidden
            />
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
    minWidth: 0,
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
    flexShrink: 0,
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
  captionScroll: {
    maxHeight: 120,
    flexGrow: 0,
    paddingHorizontal: 20,
    paddingTop: 10,
  },
  captionContent: {
    alignItems: 'center',
  },
  captionText: {
    fontSize: 15,
    lineHeight: 21,
    fontFamily: LucidFonts.interRegular,
    color: '#FFFFFF',
    textAlign: 'center',
  },
  liveRegion: {
    position: 'absolute',
    width: 1,
    height: 1,
    overflow: 'hidden',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 12,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minWidth: 120,
    minHeight: 44,
    maxWidth: '100%',
    flexShrink: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  actionDisabled: {
    opacity: 0.5,
  },
  actionLabel: {
    flexShrink: 1,
    fontSize: 15,
    fontFamily: LucidFonts.interSemiBold,
    color: '#FFFFFF',
  },
}));
