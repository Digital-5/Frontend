import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palettes, type ThemePreference } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { checkServer, type ServerCheck } from '../service/api';
import { getAppStats } from '../service/AppStats';
import { DEFAULT_API_URL, getApiUrl, setApiUrl } from '../service/config';
import { errorText } from '../service/errorDetails';
import { clearCrashReport, loadCrashReport } from '../service/crashLog';
import ActionButton, { ActionRow } from '../components/ActionButton';
import ErrorDetails from '../components/ErrorDetails';
import Icon from '../components/Icon';
import InboxProtection, { type InboxActions } from '../components/InboxProtection';
import Invitations, { type InvitationActions } from '../components/Invitations';
import ScreenHeader from '../components/ScreenHeader';
import type { Account } from '../service/Messenger';
import type { ScreenSecuritySetting } from './useScreenSecurity';

type Props = {
  account: Account | null;
  inboxActions: InboxActions;
  lastError: string;
  onClearError: () => void;
  onError: (operation: string, error: unknown) => void;
  themePreference: ThemePreference;
  onChangeTheme: (preference: ThemePreference) => Promise<void>;
  screenSecurity?: ScreenSecuritySetting;
  onBack: () => void;
  invitationActions?: InvitationActions;
  onActivateAccount?: () => void;
  isRestricted?: boolean;
  onServerChange?: () => void;
  notifications?: { enabled: boolean; error: string; onEnable: () => Promise<void> };
};

const SERVER_CHECK_INTERVAL_MS = 15000;

function ScreenSecurityCard({ enabled, busy, onChange }: ScreenSecuritySetting) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const [isFocused, setFocused] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'failed'>('idle');
  const isBusy = busy || status === 'saving';
  const inFlight = useRef(false);

  const change = async (next: boolean) => {
    if (busy || inFlight.current || next === enabled) return;
    inFlight.current = true;
    setStatus('saving');
    try {
      await onChange(next);
      setStatus('idle');
    } catch {
      setStatus('failed');
    } finally {
      inFlight.current = false;
    }
  };

  return (
    <>
      <Text accessibilityRole="header" style={styles.sectionLabel}>Privacy</Text>
      <View style={[styles.card, styles.privacyCard]}>
        <View style={styles.switchRow}>
          <Text accessible={false} style={styles.rowValue}>Screen security</Text>
          <View style={[styles.switchFrame, isFocused && styles.switchFocused]}>
            <Switch
              accessible
              focusable
              accessibilityRole="switch"
              accessibilityLabel="Screen security"
              accessibilityHint="Controls screen capture for the chat list and signed-out settings. Sensitive screens stay protected."
              accessibilityState={{ checked: enabled, disabled: isBusy, busy: isBusy }}
              value={enabled}
              disabled={isBusy}
              onValueChange={change}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              trackColor={{ false: colors.outline, true: colors.tertiaryText }}
              thumbColor={colors.surface}
              style={styles.securitySwitch}
            />
          </View>
        </View>
        {status === 'failed' && (
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.privacyText, styles.error]}>
            Could not save screen security. Try again.
          </Text>
        )}
        <Text style={styles.privacyText}>
          Block screenshots, screen recordings and app-switcher previews across D5 on this device where supported.
        </Text>
        <Text style={styles.privacyText}>
          Turning this off allows capture of the chat list and signed-out settings only. Sign-up, invite codes, device transfer, identity verification and chats stay protected.
        </Text>
      </View>
    </>
  );
}

function ServerStatus({ baseUrl }: { baseUrl: string }) {
  const styles = useStyles();
  const [result, setResult] = useState<ServerCheck | null>(null);
  const [checking, setChecking] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    let running = false;
    const run = async () => {
      if (!active || running) return;
      running = true;
      setChecking(true);
      const next = await checkServer(baseUrl);
      if (active) {
        setResult(next);
        setChecking(false);
      }
      running = false;
    };
    void run();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void run();
    }, SERVER_CHECK_INTERVAL_MS);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
    };
  }, [baseUrl, refresh]);

  return (
    <View style={styles.card}>
      <Text style={styles.rowLabel}>Server status</Text>
      <Text accessibilityLiveRegion="polite" style={styles.rowValue}>
        {result?.state ?? 'Checking…'}
      </Text>
      <Text selectable style={styles.rowValueSmall}>{baseUrl}</Text>
      {result && (
        <>
          <Text style={styles.hint}>
            {result.httpStatus ? `HTTP ${result.httpStatus} · ` : ''}
            {result.readiness ? `${result.readiness} · ` : ''}
            {result.durationMs} ms · Checked at {new Date(result.checkedAt).toLocaleTimeString()}
          </Text>
          {!!result.details && <ErrorDetails source="server" details={result.details} />}
        </>
      )}
      <View style={styles.rowGap}>
        <ActionButton variant="secondary" busy={checking} label={checking ? 'Checking now…' : 'Check now'}
          onPress={() => setRefresh(value => value + 1)} />
      </View>
    </View>
  );
}

export default function SettingsView({
  account, inboxActions, lastError, onClearError, onError, themePreference, onChangeTheme, onBack,
  screenSecurity, notifications, invitationActions, onActivateAccount, isRestricted, onServerChange,
}: Props) {
  const mode = useTheme();
  const colors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width, fontScale = 1 } = useWindowDimensions();
  const stackOptions = width - 72 < 3 * 76 * Math.max(fontScale, 1) + 16;
  const [baseUrl, setBaseUrl] = useState(getApiUrl);
  const [url, setUrl] = useState(baseUrl);
  const [saved, setSaved] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [crashReport, setCrashReport] = useState('');
  const { appVersion, appBuildNumber, appId } = getAppStats();
  const hasServerAccess = !!account && !isRestricted && !savingUrl;
  const invitations = hasServerAccess && !onActivateAccount ? invitationActions : undefined;

  useEffect(() => {
    loadCrashReport().then(setCrashReport).catch((e: unknown) => onError('Load crash report', e));
  }, [onError]);

  const save = async (value: string) => {
    if (savingUrl) return;
    setSavingUrl(true);
    setSaved(false);
    try {
      const applied = await setApiUrl(value);
      setBaseUrl(applied);
      setUrl(applied);
      setSaved(true);
      if (applied !== baseUrl) onServerChange?.();
    } catch (e) {
      onError('Save server URL', e);
      Alert.alert('Could not save server URL', errorText(e));
    } finally {
      setSavingUrl(false);
    }
  };

  const changeTheme = async (nextPreference: ThemePreference) => {
    if (nextPreference === themePreference || savingTheme) return;
    setSavingTheme(true);
    try {
      await onChangeTheme(nextPreference);
    } catch (e) {
      onError('Save appearance', e);
      Alert.alert('Could not save appearance', errorText(e));
    } finally {
      setSavingTheme(false);
    }
  };

  return (
    <View style={styles.container}>
      <ScreenHeader title="Settings" onBack={onBack} />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        <Text style={styles.sectionLabel}>Appearance</Text>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Color mode</Text>
          <View style={[styles.options, stackOptions && styles.stackedOptions]}>
            {(['system', 'light', 'dark'] as const).map((option) => (
              <TouchableOpacity
                key={option}
                accessibilityRole="radio"
                aria-checked={themePreference === option}
                accessibilityState={{ checked: themePreference === option, disabled: savingTheme }}
                disabled={savingTheme}
                style={[styles.themeOption, themePreference === option ? styles.themeOptionActive : styles.themeOptionInactive]}
                onPress={() => void changeTheme(option)}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  style={themePreference === option ? styles.selectedOptionText : styles.optionText}
                >
                  {THEME_LABELS[option]}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {themePreference === 'system' && (
            <Text style={styles.hint}>Currently: {THEME_LABELS[mode]}</Text>
          )}
        </View>

        {screenSecurity && <ScreenSecurityCard {...screenSecurity} />}

        {account && (
          <>
            <Text style={styles.sectionLabel}>Account</Text>
            <View style={styles.card}>
              <Text style={styles.rowLabel}>Username</Text>
              <Text selectable style={styles.rowValue}>{account.username}</Text>
              {invitations && (
                <View accessible accessibilityLabel="Verified account" style={styles.verified}>
                  <Icon name="checkmark-single" size={17} color={colors.tertiaryText} />
                  <Text style={styles.verifiedText}>Verified account</Text>
                </View>
              )}
              {onActivateAccount && (
                <View style={styles.activation}>
                  <Text style={styles.rowValueSmall}>Activate your account with an invite code to keep using D5.</Text>
                  <ActionButton label="Activate account" disabled={savingUrl} onPress={onActivateAccount} />
                </View>
              )}
            </View>
            {invitations && (
              <>
                <Text style={styles.sectionLabel}>Invitations</Text>
                <View style={styles.card}>
                  <Invitations key={`${baseUrl}:${account.userId}`} actions={invitations} />
                </View>
              </>
            )}
          </>
        )}

        {hasServerAccess && (
          <>
            <Text style={styles.sectionLabel}>Inbox protection</Text>
            <View style={styles.card}>
              <InboxProtection key={`${baseUrl}:${account.userId}`} actions={inboxActions} />
            </View>
          </>
        )}

        {notifications && hasServerAccess && (
          <>
            <Text style={styles.sectionLabel}>Notifications</Text>
            <View style={styles.card}>
              <Text style={styles.rowValueSmall}>Alerts never show the sender or message text.</Text>
              {notifications.enabled && !notifications.error ? (
                <Text style={[styles.rowLabel, styles.rowGap]}>Enabled on this device</Text>
              ) : (
                <View style={styles.rowGap}>
                  <ActionButton
                    label={enabling ? 'Enabling…' : 'Enable notifications'}
                    variant="secondary"
                    busy={enabling}
                    onPress={async () => {
                      setEnabling(true);
                      try {
                        await notifications.onEnable();
                      } finally {
                        setEnabling(false);
                      }
                    }}
                  />
                </View>
              )}
              {!!notifications.error && <Text style={[styles.rowValueSmall, styles.error]}>{notifications.error}</Text>}
            </View>
          </>
        )}

        <Text style={styles.sectionLabel}>Server</Text>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Backend base URL</Text>
          <TextInput
            keyboardAppearance={mode}
            accessibilityLabel="Backend base URL"
            style={styles.input}
            value={url}
            onChangeText={(value) => { setUrl(value); setSaved(false); }}
            editable={!savingUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder={DEFAULT_API_URL}
            placeholderTextColor={colors.onSurfaceVariant}
          />
          <View style={styles.rowGap}>
            <ActionRow>
              <ActionButton label={savingUrl ? 'Saving…' : saved ? 'Saved ✓' : 'Save'} busy={savingUrl} onPress={() => void save(url)} />
              <ActionButton label="Reset" variant="secondary" disabled={savingUrl} onPress={() => void save('')} />
            </ActionRow>
          </View>
          <Text style={styles.hint}>Default: {DEFAULT_API_URL}</Text>
        </View>

        <Text style={styles.sectionLabel}>Developer diagnostics</Text>
        <ServerStatus key={baseUrl} baseUrl={baseUrl} />
        <View style={styles.card}>
          <Text style={styles.rowLabel}>App build</Text>
          <Text selectable style={styles.rowValueSmall}>
            {appVersion ?? 'Unknown version'}{appBuildNumber ? ` (${appBuildNumber})` : ''} · {__DEV__ ? 'Development' : 'Release'}
          </Text>
          {!!appId && <Text selectable style={styles.rowValueSmall}>{appId}</Text>}
        </View>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last app error (this session)</Text>
          {lastError ? <ErrorDetails details={lastError} onError={onError} /> : <Text style={styles.rowValueSmall}>None</Text>}
          {!!lastError && (
            <ActionButton label="Clear" accessibilityLabel="Clear app error" variant="link" onPress={onClearError} />
          )}
        </View>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last crash (previous runs)</Text>
          {crashReport ? <ErrorDetails source="crash" details={crashReport} onError={onError} /> : <Text style={styles.rowValueSmall}>None</Text>}
          {!!crashReport && (
            <ActionButton
              label="Clear"
              accessibilityLabel="Clear crash report"
              variant="link"
              onPress={() => clearCrashReport().then(() => setCrashReport('')).catch((e: unknown) => onError('Clear crash report', e))}
            />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const THEME_LABELS: Record<ThemePreference, string> = { system: 'System', light: 'Light', dark: 'Dark' };

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surface },
  content: { paddingHorizontal: 20, gap: 8 },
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
  privacyCard: { gap: 8 },
  privacyText: { ...LucidTypeScale.bodyMd, color: LucidColors.onSurfaceVariant },
  switchRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  switchFrame: { borderRadius: 14, borderWidth: 2, borderColor: LucidColors.surfaceContainerLow, paddingHorizontal: 4 },
  switchFocused: { borderColor: LucidColors.primary },
  securitySwitch: { minWidth: 48, minHeight: 48 },
  rowLabel: { fontSize: 12, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant },
  rowGap: { marginTop: 12 },
  rowValue: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 2 },
  rowValueSmall: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, marginTop: 2 },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  verifiedText: { flexShrink: 1, fontSize: 13, fontFamily: LucidFonts.interMedium, color: LucidColors.tertiaryText },
  activation: { gap: 12, marginTop: 12 },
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
  options: { flexDirection: 'row', gap: 8, marginTop: 12 },
  stackedOptions: { flexDirection: 'column' },
  selectedOptionText: { color: LucidColors.onAction, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  themeOption: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeOptionActive: { backgroundColor: LucidColors.primaryDim },
  themeOptionInactive: { backgroundColor: LucidColors.surfaceContainerHigh },
  optionText: { color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  hint: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, marginTop: 10 },
}));
