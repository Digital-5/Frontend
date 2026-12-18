import { useState } from 'react';
import {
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
import { Modal } from '../components';
import LucidColors from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';

type SignupViewProps = {
  onSubmit?: (_credentials: { username: string }) => void | Promise<void>;
  error?: string;
  onOpenSettings?: () => void;
};

export default function SignupView({ onSubmit, error, onOpenSettings }: SignupViewProps) {
  const insets = useSafeAreaInsets();
  const [username, setUsername] = useState('');
  const [getHelpBtn, setGetHelpBtn] = useState(false);
  const [showInfoModal, setShowInfoModal] = useState(false);

  const [submitting, setSubmitting] = useState(false);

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
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="Username"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            placeholderTextColor={LucidColors.onSurfaceVariant}
          />
          <TouchableOpacity
            style={styles.infoButton}
            onPress={() => setShowInfoModal(true)}
            activeOpacity={0.7}
          >
            <Ionicons name="information-circle-outline" size={22} color={LucidColors.onSurfaceVariant} />
          </TouchableOpacity>
        </View>

        {/* Request access button */}
        <TouchableOpacity
          onPress={handleSignup}
          activeOpacity={0.85}
          disabled={!/^[a-z0-9]{4,30}$/.test(username) || submitting}
        >
          <LinearGradient
            colors={
              username !== ''
                ? [LucidColors.primary, LucidColors.primaryDim]
                : [LucidColors.surfaceContainerHigh, LucidColors.surfaceContainerHigh]
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.button}
          >
            <Text style={styles.buttonText}>{submitting ? 'Creating account...' : 'Create account'}</Text>
          </LinearGradient>
        </TouchableOpacity>
        {!!error && <Text style={styles.errorText}>{error}</Text>}

        {/* Need help */}
        <TouchableOpacity
          style={styles.helpLink}
          onPress={() => setGetHelpBtn(true)}
          activeOpacity={0.7}
        >
          <Text style={styles.helpText}>Need help?</Text>
        </TouchableOpacity>
      </View>

      <Modal
        visible={getHelpBtn}
        title="Need Help?"
        message="For assistance, please contact support at support@example.com"
        onClose={() => setGetHelpBtn(false)}
        confirmText="Got it"
      />

      <Modal
        visible={showInfoModal}
        title="Information"
        message="Choose a unique username using 4-30 lowercase letters or numbers. Your encryption keys are created and stored on this device."
        onClose={() => setShowInfoModal(false)}
        confirmText="Got it"
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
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
  errorText: {
    color: '#ff8080',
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
  inputRow: {
    position: 'relative',
  },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 16,
    paddingRight: 52,
    fontSize: 15,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
    borderWidth: 1,
    borderColor: 'rgba(72, 69, 92, 0.15)',
  },
  infoButton: {
    position: 'absolute',
    right: 16,
    top: '50%',
    marginTop: -11,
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
    color: '#fff',
    letterSpacing: 0.2,
  },
  helpLink: {
    alignItems: 'center',
  },
  helpText: {
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.primary,
  },
});
