import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { DeliveryDeniedError } from '../service/DeliveryDenied';
import { MAX_PHOTO_CAPTION_LENGTH } from '../service/PhotoProtocol';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';
import { getInputLimitState, INPUT_WARNING_COLORS } from '../views/profileInputLimit';
import { PrivacyModal } from './ScreenPrivacy';

const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
};

const useFallbackReducedMotion = () => false;
const useSafeReducedMotion =
  typeof AccessibilityInfo?.isReduceMotionEnabled === 'function'
    ? useReducedMotion
    : useFallbackReducedMotion;

export type PhotoPreviewModalProps = {
  visible: boolean;
  base64: string | null;
  disabled?: boolean;
  onClose: () => void;
  onSend: (_caption?: string) => Promise<void>;
};

type PreviewContentProps = {
  base64: string;
  disabled?: boolean;
  onClose: () => void;
  onSend: (_caption?: string) => Promise<void>;
};

function showAlert(text: string): void {
  if (Platform.OS === 'web') window.alert(text);
  else Alert.alert('Photo', text);
}

export function PhotoPreviewModal({
  visible,
  base64,
  disabled = false,
  onClose,
  onSend,
}: PhotoPreviewModalProps) {
  if (!visible || !base64) return null;
  return <PreviewContent base64={base64} disabled={disabled} onClose={onClose} onSend={onSend} />;
}

function PreviewContent({ base64, disabled = false, onClose, onSend }: PreviewContentProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reducedMotion = useSafeReducedMotion();

  const [caption, setCaption] = useState('');
  const [captionFocused, setCaptionFocused] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number } | null>(null);

  const sendingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const currentMetrics = typeof Keyboard.metrics === 'function' ? Keyboard.metrics() : null;
    if (currentMetrics && Number.isFinite(currentMetrics.height) && currentMetrics.height > 0) {
      setKeyboardHeight(Math.ceil(currentMetrics.height));
    }
    const handleShow = (event?: { endCoordinates?: { height?: number } }) => {
      const raw = event?.endCoordinates?.height;
      const nextHeight = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.ceil(raw)) : 0;
      setKeyboardHeight(nextHeight);
    };
    const handleHide = () => setKeyboardHeight(0);
    const showSub = Keyboard.addListener('keyboardDidShow', handleShow);
    const hideSub = Keyboard.addListener('keyboardDidHide', handleHide);
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const captionLimit = getInputLimitState({
    value: caption,
    limit: MAX_PHOTO_CAPTION_LENGTH,
    focused: captionFocused,
    showAtPercent: 80,
  });

  const sendDisabled = disabled || isSending || captionLimit.isOverLimit;

  const requestClose = () => {
    if (sendingRef.current) return;
    onClose();
  };

  const handleSend = async () => {
    if (disabled || captionLimit.isOverLimit || sendingRef.current) return;
    sendingRef.current = true;
    setIsSending(true);
    const trimmed = caption.trim() || undefined;
    try {
      await (trimmed ? onSend(trimmed) : onSend());
      if (mountedRef.current) {
        onClose();
      }
    } catch (error) {
      if (mountedRef.current) {
        const message = error instanceof DeliveryDeniedError
          ? error.message
          : 'Could not send this photo. Try again or choose another still image.';
        showAlert(message);
      }
    } finally {
      sendingRef.current = false;
      if (mountedRef.current) setIsSending(false);
    }
  };

  const fallbackHeight = Math.max(height - insets.top - insets.bottom - 180, 200);
  const imageWidth = viewportSize && viewportSize.width > 0 ? viewportSize.width : width;
  const imageHeight = viewportSize && viewportSize.height > 0 ? viewportSize.height : fallbackHeight;
  const composerPaddingBottom = Platform.OS === 'android' && keyboardHeight > 0
    ? keyboardHeight + 8
    : insets.bottom + 12;

  return (
    <PrivacyModal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={requestClose}
    >
      <View
        style={styles.backdrop}
        accessibilityViewIsModal
        onAccessibilityEscape={requestClose}
      >
        <KeyboardAvoidingView
          style={styles.flex}
          behavior="padding"
          enabled={Platform.OS === 'ios'}
        >
          <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
            <Pressable
              accessibilityLabel="Cancel photo"
              accessibilityRole="button"
              accessibilityState={{ disabled: isSending }}
              disabled={isSending}
              onPress={requestClose}
              style={[styles.cancelButton, isSending && styles.buttonDisabled]}
            >
              <Ionicons
                name="close"
                size={24}
                color="#FFFFFF"
                {...DECORATIVE_ICON_PROPS}
              />
            </Pressable>
            <Text accessibilityRole="header" style={styles.title} numberOfLines={1}>
              Preview
            </Text>
            <View style={styles.headerSpacer} {...DECORATIVE_ICON_PROPS} />
          </View>

          <View
            style={styles.viewport}
            onLayout={(e) => {
              const { width: w, height: h } = e.nativeEvent.layout;
              if (w > 0 && h > 0) {
                setViewportSize((prev) => (prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }));
              }
            }}
          >
            <Image
              accessible
              accessibilityLabel="Selected photo preview"
              source={{ uri: `data:image/jpeg;base64,${base64}` }}
              resizeMode="contain"
              style={{ width: imageWidth, height: imageHeight }}
            />
          </View>

          <View style={[styles.composer, { paddingBottom: composerPaddingBottom }]}>
            {captionLimit.tone !== 'hidden' ? (
              <View style={styles.supportingRow}>
                <View style={styles.supportingLead}>
                  {captionLimit.isOverLimit ? (
                    <Text
                      accessibilityRole="alert"
                      accessibilityLiveRegion="polite"
                      style={styles.captionError}
                    >
                      {`Caption must be ${MAX_PHOTO_CAPTION_LENGTH} characters or less.`}
                    </Text>
                  ) : null}
                </View>
                <Text
                  testID="photo-caption-counter"
                  accessibilityLabel={captionLimit.counterAccessibilityLabel}
                  style={[
                    styles.captionCounter,
                    captionLimit.tone === 'warning' && styles.captionCounterWarning,
                    captionLimit.tone === 'error' && styles.captionCounterError,
                  ]}
                >
                  {captionLimit.counterText}
                </Text>
              </View>
            ) : null}
            <View style={styles.composerRow}>
              <TextInput
                keyboardAppearance={mode}
                accessibilityLabel="Photo caption"
                accessibilityHint={`Optional, maximum ${MAX_PHOTO_CAPTION_LENGTH} characters`}
                aria-invalid={captionLimit.isOverLimit}
                placeholder="Add a caption…"
                placeholderTextColor={LucidColors.onSurfaceVariant}
                value={caption}
                editable={!isSending}
                multiline
                onChangeText={(next) => {
                  if (sendingRef.current) return;
                  setCaption(next);
                }}
                onFocus={() => setCaptionFocused(true)}
                onBlur={() => setCaptionFocused(false)}
                style={[
                  styles.captionInput,
                  captionFocused && styles.captionInputFocused,
                  captionLimit.isOverLimit && styles.captionInputError,
                ]}
              />
              <TouchableOpacity
                accessible
                accessibilityLabel="Send photo"
                accessibilityRole="button"
                accessibilityState={{ busy: isSending, disabled: sendDisabled }}
                aria-busy={isSending}
                activeOpacity={0.85}
                disabled={sendDisabled}
                onPress={() => void handleSend()}
              >
                <LinearGradient
                  colors={
                    sendDisabled
                      ? [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
                      : [LucidColors.actionGradientStart, LucidColors.primaryDim]
                  }
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.sendButton}
                >
                  {isSending ? (
                    <View {...DECORATIVE_ICON_PROPS} pointerEvents="none">
                      {reducedMotion ? (
                        <Ionicons
                          name="time-outline"
                          size={20}
                          color={LucidColors.onSurfaceVariant}
                          {...DECORATIVE_ICON_PROPS}
                        />
                      ) : (
                        <ActivityIndicator
                          color={LucidColors.onSurfaceVariant}
                          {...DECORATIVE_ICON_PROPS}
                        />
                      )}
                    </View>
                  ) : (
                    <Ionicons
                      name="send"
                      size={20}
                      color={sendDisabled ? LucidColors.onSurfaceVariant : LucidColors.onAction}
                      {...DECORATIVE_ICON_PROPS}
                    />
                  )}
                </LinearGradient>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </PrivacyModal>
  );
}

const useStyles = themedStyles((LucidColors) => {
  const warningColor = LucidColors === palettes.light ? INPUT_WARNING_COLORS.light : INPUT_WARNING_COLORS.dark;
  return StyleSheet.create({
    flex: {
      flex: 1,
    },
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
    cancelButton: {
      minWidth: 44,
      minHeight: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255, 255, 255, 0.14)',
    },
    buttonDisabled: {
      opacity: 0.5,
    },
    title: {
      flex: 1,
      textAlign: 'center',
      fontSize: 17,
      fontFamily: LucidFonts.interSemiBold,
      color: '#FFFFFF',
    },
    headerSpacer: {
      width: 44,
      height: 44,
    },
    viewport: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    composer: {
      backgroundColor: LucidColors.surfaceContainerLow,
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 6,
    },
    supportingRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 18,
    },
    supportingLead: {
      flex: 1,
      flexShrink: 1,
    },
    captionError: {
      ...LucidTypeScale.bodyMdMedium,
      color: LucidColors.errorText,
    },
    captionCounter: {
      ...LucidTypeScale.bodyMd,
      color: LucidColors.onSurfaceVariant,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
      flexShrink: 0,
    },
    captionCounterWarning: {
      fontFamily: LucidFonts.interMedium,
      color: warningColor,
    },
    captionCounterError: {
      fontFamily: LucidFonts.interSemiBold,
      color: LucidColors.errorText,
    },
    composerRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 10,
    },
    captionInput: {
      flex: 1,
      backgroundColor: LucidColors.surfaceContainerHighest,
      borderRadius: 22,
      paddingHorizontal: 16,
      paddingVertical: 10,
      fontSize: 15,
      lineHeight: 20,
      fontFamily: LucidFonts.interRegular,
      color: LucidColors.onSurface,
      maxHeight: 120,
      minHeight: 48,
      borderWidth: 1,
      borderColor: LucidColors.outline,
    },
    captionInputFocused: {
      borderColor: LucidColors.primary,
    },
    captionInputError: {
      borderColor: LucidColors.errorText,
    },
    sendButton: {
      minWidth: 48,
      minHeight: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      shadowColor: LucidColors.primaryDim,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.4,
      shadowRadius: 8,
      elevation: 8,
    },
  });
});
