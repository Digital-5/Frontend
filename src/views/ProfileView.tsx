import { useState } from 'react';
import {
  Image,
  ImageSourcePropType,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { encodeContactQr } from '../service/contactQr';
import { errorText } from '../service/errorDetails';
import { PROFILE_LIMITS, type Account, type Profile } from '../service/Messenger';
import { SafetyNumber } from '../components';
import ActionButton, { ActionRow, NavigationCard } from '../components/ActionButton';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';

type Props = {
  account: Account;
  profile: Profile;
  avatar: ImageSourcePropType;
  onSave: (profile: Profile) => Promise<void>;
  onBack: () => void;
  onMoveToNewPhone: () => void;
  /** This phone's own safety number, once loaded. */
  safetyNumber?: string;
};

export default function ProfileView({ account, profile, avatar, onSave, onBack, onMoveToNewPhone, safetyNumber }: Props) {
  const mode = useTheme();
  const colors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [editing, setEditing] = useState(false);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [status, setStatus] = useState(profile.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const startEditing = () => {
    setDisplayName(profile.displayName);
    setStatus(profile.status);
    setError('');
    setEditing(true);
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave({ displayName, status });
      setEditing(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const shownName = profile.displayName || account.username;
  let qrValue: string | null = null;
  try {
    qrValue = encodeContactQr(account.username, safetyNumber);
  } catch {
    qrValue = null;
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScreenHeader title="My profile" onBack={onBack} />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        <View style={styles.profileCard}>
          <Image source={avatar} style={styles.profileAvatar} accessible={false} />
          <Text style={styles.profileName}>{shownName}</Text>
          <Text style={styles.subtext}>@{account.username}</Text>
          {!!profile.status && <Text style={styles.statusText}>{profile.status}</Text>}
        </View>

        <Text style={styles.sectionLabel}>Username</Text>
        <View style={[styles.card, styles.lockedRow]}>
          <View style={styles.lockedText}>
            <Text selectable style={styles.rowValue}>@{account.username}</Text>
            <Text style={styles.hint}>Your username is permanent and cannot be changed.</Text>
          </View>
          <View accessible accessibilityLabel="Locked">
            <Icon name="lock" size={18} color={colors.onSurfaceVariant} />
          </View>
        </View>

        <Text style={styles.sectionLabel}>Profile</Text>
        <View style={styles.card}>
          {editing ? (
            <>
              <Text style={styles.rowLabel}>Display name</Text>
              <TextInput
                keyboardAppearance={mode}
                accessibilityLabel="Display name"
                autoFocus
                editable={!saving}
                maxLength={PROFILE_LIMITS.displayName}
                placeholder={account.username}
                placeholderTextColor={colors.onSurfaceVariant}
                value={displayName}
                onChangeText={setDisplayName}
                style={styles.input}
              />
              <Text style={[styles.rowLabel, styles.rowGap]}>Status</Text>
              <TextInput
                keyboardAppearance={mode}
                accessibilityLabel="Status"
                editable={!saving}
                maxLength={PROFILE_LIMITS.status}
                multiline
                placeholder="Tell others something about you"
                placeholderTextColor={colors.onSurfaceVariant}
                value={status}
                onChangeText={setStatus}
                style={[styles.input, styles.statusInput]}
              />
              <Text style={styles.hint}>Saved only on this device.</Text>
              {!!error && <Text accessibilityRole="alert" style={[styles.hint, styles.error]}>{error}</Text>}
              <View style={styles.rowGap}>
                <ActionRow>
                  <ActionButton label="Cancel" variant="secondary" disabled={saving} onPress={() => setEditing(false)} />
                  <ActionButton label={saving ? 'Saving…' : 'Save'} busy={saving} onPress={() => void save()} />
                </ActionRow>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.rowLabel}>Display name</Text>
              <Text style={styles.rowValue}>{profile.displayName || 'Not set'}</Text>
              <Text style={[styles.rowLabel, styles.rowGap]}>Status</Text>
              <Text style={styles.rowValue}>{profile.status || 'Not set'}</Text>
              <View style={styles.rowGap}>
                <ActionButton label="Edit profile" icon="edit" variant="secondary" onPress={startEditing} />
              </View>
            </>
          )}
        </View>

        <Text style={styles.sectionLabel}>Share your account</Text>
        <View style={[styles.card, styles.qrCard]}>
          {qrValue && (
            <View style={styles.qrWrapper}>
              <QRCode value={qrValue} size={180} ecl="M" backgroundColor={colors.qrBackground} color={colors.qrForeground} />
            </View>
          )}
          <Text selectable style={styles.qrUsername}>@{account.username}</Text>
          <Text style={[styles.hint, styles.qrHint]}>
            Friends can scan this code in New Chat to add you without typing your username.
          </Text>
        </View>

        <Text style={styles.sectionLabel}>Your safety number</Text>
        <View style={styles.card}>
          <SafetyNumber value={safetyNumber} />
          <Text style={styles.hint}>
            Your contacts see this number for you, for example when you move to a new phone. Compare it with
            what their phone shows to be sure your messages reach only you.
          </Text>
        </View>

        <Text style={styles.sectionLabel}>Device</Text>
        <NavigationCard
          label="Move to a new phone"
          description="Scan the code on your new phone."
          icon="scan-code"
          onPress={onMoveToNewPhone}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surface },
  content: { paddingHorizontal: 20, gap: 8 },
  profileCard: { alignItems: 'center', padding: 28, gap: 8, borderRadius: 24, backgroundColor: LucidColors.surfaceContainerLow },
  profileAvatar: { width: 96, height: 96, borderRadius: 48, marginBottom: 8, borderWidth: 2, borderColor: LucidColors.primary },
  profileName: { fontSize: 22, fontFamily: LucidFonts.manropeBold, color: LucidColors.onSurface, textAlign: 'center' },
  subtext: { fontSize: 14, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, textAlign: 'center' },
  statusText: { fontSize: 14, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, textAlign: 'center', marginTop: 4 },
  sectionLabel: {
    fontSize: 12,
    fontFamily: LucidFonts.interSemiBold,
    color: LucidColors.onSurfaceVariant,
    textTransform: 'uppercase',
    letterSpacing: 1.1,
    marginTop: 16,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  card: { backgroundColor: LucidColors.surfaceContainerLow, borderRadius: 16, padding: 16 },
  qrCard: { alignItems: 'center', gap: 8 },
  qrWrapper: { alignSelf: 'center', padding: 16, borderRadius: 20, backgroundColor: LucidColors.qrBackground },
  qrUsername: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 4 },
  qrHint: { textAlign: 'center', marginTop: 0 },
  lockedRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  lockedText: { flex: 1 },
  rowLabel: { fontSize: 12, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant },
  rowGap: { marginTop: 12 },
  rowValue: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 2 },
  hint: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, marginTop: 6 },
  error: { color: LucidColors.errorText },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderRadius: 14,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 8,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  statusInput: { minHeight: 72, textAlignVertical: 'top' },
}));
