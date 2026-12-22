import { useEffect, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

type SignupViewProps = {
  onSubmit?: (_credentials: { username: string }) => void | Promise<void>;
  error?: string;
  onOpenSettings?: () => void;
  onMoveFromOldPhone?: () => void;
};

export default function SignupView({ onSubmit, error, onOpenSettings, onMoveFromOldPhone }: SignupViewProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const isWebPreview = Platform.OS === 'web';

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const handleSignup = async () => {
    if (!/^[a-z0-9]{4,30}$/.test(username)) return;
    setSubmitting(true);
    try {
      await onSubmit?.({ username });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      // Edge-to-edge Android leaves a stale offset after the keyboard hides, so only avoid while it is shown.
      enabled={Platform.OS === 'ios' || keyboardVisible}
    >
      {onOpenSettings && (
        <TouchableOpacity
          testID="signup-settings"
          accessibilityLabel="Settings"
          style={[styles.settingsButton, { top: insets.top + 12 }]}
          onPress={onOpenSettings}
          activeOpacity={0.7}
        >
          <Ionicons name="settings-outline" size={24} color={LucidColors.onSurfaceVariant} />
        </TouchableOpacity>
      )}
      <View style={[styles.inner, { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 24 }]}>
        {/* Logo */}
        <Image
          source={require('../../assets/D5_icon.png')}
          style={styles.logo}
          resizeMode="contain"
        />

        {/* Title area */}
        <View style={styles.titleArea}>
          <Text style={styles.eyebrow}>Get started</Text>
          <Text style={styles.title}>Sign Up</Text>
        </View>

        {/* Username input */}
        <View>
          <TextInput
            keyboardAppearance={mode}
            style={styles.input}
            placeholder="Username"
            editable={!isWebPreview}
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={LucidColors.onSurfaceVariant}
          />
          <Text style={styles.hint}>
            {isWebPreview ? 'Use the mobile app to create or move an account.' : 'Use 4-30 lowercase letters or numbers.'}
          </Text>
        </View>

        {/* Request access button */}
        <TouchableOpacity
          onPress={handleSignup}
          activeOpacity={0.85}
          disabled={isWebPreview || !/^[a-z0-9]{4,30}$/.test(username) || submitting}
        >
          <LinearGradient
            colors={
              username !== ''
                ? [LucidColors.actionGradientStart, LucidColors.primaryDim]
                : [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.button}
          >
            <Text style={[styles.buttonText, !username && mode === 'light' && styles.disabledText]}>
              {submitting ? 'Creating account...' : 'Create account'}
            </Text>
          </LinearGradient>
        </TouchableOpacity>
        {!!error && <Text style={styles.errorText}>{error}</Text>}
        {!isWebPreview && onMoveFromOldPhone && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onMoveFromOldPhone}
            disabled={submitting}
            style={styles.moveButton}
            activeOpacity={0.7}
          >
            <Ionicons name="phone-portrait-outline" size={18} color={LucidColors.primary} />
            <Text style={styles.moveText}>Already have an account? Move from my old phone</Text>
          </TouchableOpacity>
        )}

      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: LucidColors.surface,
  },
  settingsButton: {
    position: 'absolute',
    right: 20,
    zIndex: 1,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
  },
  moveText: {
    color: LucidColors.primary,
    fontFamily: LucidFonts.interSemiBold,
    fontSize: 14,
    textAlign: 'center',
    flexShrink: 1,
  },
  errorText: {
    color: LucidColors.errorText,
    textAlign: 'center',
  },
  inner: {
    flex: 1,
    paddingHorizontal: 28,
    justifyContent: 'center',
    gap: 20,
  },
  logo: {
    width: 120,
    height: 120,
    alignSelf: 'center',
    marginBottom: 8,
  },
  titleArea: {
    gap: 4,
  },
  eyebrow: {
    fontSize: 14,
    fontFamily: LucidFonts.interMedium,
    color: LucidColors.onSurfaceVariant,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  title: {
    fontSize: 40,
    fontFamily: LucidFonts.manropeExtraBold,
    color: LucidColors.onSurface,
    letterSpacing: -1,
  },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 16,
    fontSize: 15,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.15)',
  },
  hint: {
    marginTop: 8,
    color: LucidColors.onSurfaceVariant,
    fontFamily: LucidFonts.interRegular,
  },
  button: {
    borderRadius: 16,
    paddingVertical: 18,
    alignItems: 'center',
    shadowColor: LucidColors.primaryDim,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 10,
  },
  buttonText: {
    fontSize: 16,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onAction,
    letterSpacing: 0.2,
  },
  disabledText: { color: LucidColors.onSurfaceVariant },
}));
