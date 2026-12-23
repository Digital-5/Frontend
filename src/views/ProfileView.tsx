import { useRef, useState } from 'react';
import {
  Image,
  ImageSourcePropType,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { encodeContactQr } from '../service/contactQr';
import { errorText } from '../service/errorDetails';
import { PROFILE_LIMITS, type Account, type Profile } from '../service/Messenger';
import { SafetyNumber } from '../components';
import ActionButton, { ActionRow, NavigationCard } from '../components/ActionButton';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';
import { getInputLimitState, INPUT_WARNING_COLORS, type InputLimitState } from './profileInputLimit';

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

const gutter = 16;
const cardPadding = 16;
const maxContentWidth = 600;
const maxQrTileSize = 320;
const wrapLongWords = Platform.OS === 'web' ? { overflowWrap: 'anywhere' as const } : {};
const HIDDEN_COUNTER_A11Y_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no' as const,
  'aria-hidden': true,
};

function FieldSupportingRow({
  testIdPrefix,
  limitState,
  errorMessage,
}: {
  testIdPrefix: string;
  limitState: InputLimitState;
  errorMessage: string;
}) {
  const styles = useStyles();
  return (
    <View testID={`${testIdPrefix}-supporting-row`} style={styles.supportingRow}>
      <View style={styles.supportingLead}>
        {limitState.isOverLimit && (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.fieldError}>
            {errorMessage}
          </Text>
        )}
      </View>
      <Text
        testID={`${testIdPrefix}-counter`}
        {...(limitState.tone === 'hidden'
          ? HIDDEN_COUNTER_A11Y_PROPS
          : { accessibilityLabel: limitState.counterAccessibilityLabel })}
        style={[
          styles.counter,
          limitState.tone === 'warning' && styles.counterWarning,
          limitState.tone === 'error' && styles.counterError,
        ]}
      >
        {limitState.counterText}
      </Text>
    </View>
  );
}

function ProfileEditor({ profile, username, onSave, onClose }: {
  profile: Profile;
  username: string;
  onSave: Props['onSave'];
  onClose: () => void;
}) {
  const mode = useTheme();
  const colors = palettes[mode];
  const styles = useStyles();
  const statusInput = useRef<TextInput>(null);
  const savingRef = useRef(false);
  const [focused, setFocused] = useState<keyof Profile | null>(null);
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [status, setStatus] = useState(profile.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const displayNameLimit = getInputLimitState({
    value: displayName,
    limit: PROFILE_LIMITS.displayName,
    focused: focused === 'displayName',
    showAtPercent: 75,
  });
  const statusLimit = getInputLimitState({
    value: status,
    limit: PROFILE_LIMITS.status,
    focused: focused === 'status',
    showAtPercent: 80,
  });
  const hasLimitError = displayNameLimit.isOverLimit || statusLimit.isOverLimit;

  const changeDisplayName = (text: string) => {
    if (savingRef.current) return;
    setDisplayName(text);
    if (error) setError('');
  };

  const changeStatus = (text: string) => {
    if (savingRef.current) return;
    setStatus(text);
    if (error) setError('');
  };

  const cancel = () => {
    if (savingRef.current) return;
    onClose();
  };

  const save = async () => {
    if (savingRef.current || hasLimitError) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onSave({ displayName, status });
    } catch (e) {
      savingRef.current = false;
      setSaving(false);
      setError(errorText(e));
      return;
    }
    onClose();
  };

  return (
    <>
      <View style={styles.field}>
        <Text style={styles.label}>Display name</Text>
        <TextInput
          keyboardAppearance={mode}
          accessibilityLabel="Display name"
          accessibilityHint={`Maximum ${PROFILE_LIMITS.displayName} characters`}
          aria-invalid={displayNameLimit.isOverLimit}
          autoFocus
          placeholder={username}
          placeholderTextColor={colors.onSurfaceVariant}
          value={displayName}
          onChangeText={changeDisplayName}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => {
            if (!savingRef.current) statusInput.current?.focus();
          }}
          onFocus={() => setFocused('displayName')}
          onBlur={() => setFocused(current => (current === 'displayName' ? null : current))}
          style={[
            styles.input,
            focused === 'displayName' && styles.focused,
            displayNameLimit.isOverLimit && styles.inputError,
          ]}
        />
        <FieldSupportingRow
          testIdPrefix="display-name"
          limitState={displayNameLimit}
          errorMessage={`Display name must be ${PROFILE_LIMITS.displayName} characters or less.`}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label}>Status</Text>
        <TextInput
          ref={statusInput}
          keyboardAppearance={mode}
          accessibilityLabel="Status"
          accessibilityHint={`Maximum ${PROFILE_LIMITS.status} characters`}
          aria-invalid={statusLimit.isOverLimit}
          multiline
          placeholder="What’s on your mind?"
          placeholderTextColor={colors.onSurfaceVariant}
          value={status}
          onChangeText={changeStatus}
          onFocus={() => setFocused('status')}
          onBlur={() => setFocused(current => (current === 'status' ? null : current))}
          style={[
            styles.input,
            styles.statusInput,
            focused === 'status' && styles.focused,
            statusLimit.isOverLimit && styles.inputError,
          ]}
        />
        <FieldSupportingRow
          testIdPrefix="status"
          limitState={statusLimit}
          errorMessage={`Status must be ${PROFILE_LIMITS.status} characters or less.`}
        />
      </View>
      {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>}
      <ActionRow>
        <ActionButton label="Cancel" variant="secondary" disabled={saving} deferBusyFeedback onPress={cancel} />
        <ActionButton label="Save" busy={saving} disabled={hasLimitError} onPress={() => void save()} />
      </ActionRow>
    </>
  );
}

export default function ProfileView({ account, profile, avatar, onSave, onBack, onMoveToNewPhone, safetyNumber }: Props) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const { bottom, left = 0, right = 0 } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [editing, setEditing] = useState(false);
  const cardWidth = Math.min(width - left - right, maxContentWidth) - 2 * (gutter + cardPadding);
  const tileSize = Math.min(maxQrTileSize, Math.max(6, cardWidth));
  // Keep a white margin around the code, including at the rounded corners.
  const quietZone = Math.ceil(tileSize / 6);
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
        style={{ marginLeft: left, marginRight: right }}
        contentContainerStyle={[styles.content, { paddingBottom: bottom + 24 }]}
      >
        <View style={[styles.card, styles.profileCard]}>
          <View style={styles.identity}>
            <LinearGradient
              colors={[colors.primary, colors.tertiaryText]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.avatarRing}
            >
              <Image source={avatar} style={[styles.avatar, editing && styles.smallAvatar]} accessible={false} />
            </LinearGradient>
            {!editing && !!profile.displayName && <Text style={styles.profileName}>{profile.displayName}</Text>}
            <Text
              selectable
              accessibilityLabel={`Username @${account.username}`}
              style={!editing && !profile.displayName ? styles.profileName : styles.username}
            >
              @{account.username}
            </Text>
          </View>
          {editing ? (
            <>
              <ProfileEditor
                profile={profile}
                username={account.username}
                onSave={onSave}
                onClose={() => setEditing(false)}
              />
              <View style={styles.privacy}>
                <View aria-hidden><Icon name="phone" size={16} color={colors.onSurfaceVariant} /></View>
                <Text style={styles.privacyText}>Your display name and status stay on this device.</Text>
              </View>
            </>
          ) : (
            <>
              {!!profile.status && <Text selectable style={styles.statusText}>{profile.status}</Text>}
              <ActionButton label="Edit profile" icon="edit" variant="secondary" onPress={() => setEditing(true)} />
            </>
          )}
        </View>

        <Text accessibilityRole="header" style={styles.sectionLabel}>Share your account</Text>
        <View style={styles.card}>
          {qrValue && (
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel={`Contact QR code for @${account.username}`}
              style={[styles.qrWrapper, { padding: quietZone }]}
            >
              <QRCode
                value={qrValue}
                size={tileSize - 2 * quietZone}
                ecl="M"
                backgroundColor={colors.qrBackground}
                color={colors.qrForeground}
              />
            </View>
          )}
          {!qrValue && (
            <Text style={[styles.hint, styles.qrHint]}>Friends can enter your username in New Chat to add you.</Text>
          )}
        </View>

        <Text accessibilityRole="header" style={styles.sectionLabel}>Your safety number</Text>
        <View style={styles.card}>
          <SafetyNumber value={safetyNumber} />
          <Text style={styles.hint}>
            Your contacts see this number for you, for example when you move to a new phone. Compare it with
            what their phone shows to be sure your messages reach only you.
          </Text>
        </View>

        <Text accessibilityRole="header" style={styles.sectionLabel}>Device</Text>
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

const useStyles = themedStyles((LucidColors) => {
  const warningColor = LucidColors === palettes.light ? INPUT_WARNING_COLORS.light : INPUT_WARNING_COLORS.dark;
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: LucidColors.surface },
    content: { width: '100%', maxWidth: maxContentWidth, alignSelf: 'center', paddingHorizontal: gutter, paddingTop: 8, gap: 10 },
    card: { backgroundColor: LucidColors.surfaceContainerLow, borderRadius: 16, padding: cardPadding, gap: 12 },
    profileCard: { borderRadius: 24, paddingTop: 22, gap: 16 },
    identity: { gap: 4 },
    avatarRing: { padding: 3, borderRadius: 54, alignSelf: 'center', marginBottom: 8 },
    avatar: { width: 100, height: 100, borderRadius: 50, borderWidth: 4, borderColor: LucidColors.surfaceContainerLow },
    smallAvatar: { width: 60, height: 60, borderRadius: 30 },
    profileName: { ...LucidTypeScale.headlineSm, color: LucidColors.onSurface, textAlign: 'center', ...wrapLongWords },
    username: { ...LucidTypeScale.bodyMdMedium, color: LucidColors.onSurfaceVariant, textAlign: 'center', ...wrapLongWords },
    statusText: { fontSize: 16, lineHeight: 23, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, textAlign: 'center', ...wrapLongWords },
    privacy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
    privacyText: { flexShrink: 1, fontSize: 13, lineHeight: 18, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant },
    sectionLabel: { ...LucidTypeScale.titleMd, color: LucidColors.onSurface, marginTop: 14, marginHorizontal: 4 },
    qrWrapper: { alignSelf: 'center', borderRadius: 16, backgroundColor: LucidColors.qrBackground },
    qrHint: { textAlign: 'center' },
    hint: { ...LucidTypeScale.bodyMd, color: LucidColors.onSurfaceVariant },
    error: { ...LucidTypeScale.bodyMdMedium, color: LucidColors.errorText },
    field: { gap: 4 },
    label: { ...LucidTypeScale.bodyMdMedium, color: LucidColors.primary, marginBottom: 4 },
    supportingRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 20,
    },
    supportingLead: { flex: 1, flexShrink: 1 },
    fieldError: { ...LucidTypeScale.bodyMdMedium, color: LucidColors.errorText },
    counter: {
      ...LucidTypeScale.bodyMd,
      color: LucidColors.onSurfaceVariant,
      fontVariant: ['tabular-nums'],
      textAlign: 'right',
      flexShrink: 0,
    },
    counterWarning: { fontFamily: LucidFonts.interMedium, color: warningColor },
    counterError: { fontFamily: LucidFonts.interSemiBold, color: LucidColors.errorText },
    input: {
      backgroundColor: LucidColors.surface,
      borderWidth: 1,
      borderColor: LucidColors.outline,
      borderRadius: 14,
      minHeight: 48,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      fontFamily: LucidFonts.interRegular,
      color: LucidColors.onSurface,
    },
    focused: { borderColor: LucidColors.primary },
    inputError: { borderColor: LucidColors.errorText },
    statusInput: { minHeight: 104, textAlignVertical: 'top' },
  });
});
