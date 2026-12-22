import { useEffect, useState } from 'react';
import { Alert, AppState, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { palettes, type ThemePreference } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { checkServer, type ServerCheck } from '../service/api';
import { getAppStats } from '../service/AppStats';
import { DEFAULT_API_URL, getApiUrl, setApiUrl } from '../service/config';
import { errorText } from '../service/errorDetails';
import { clearCrashReport, loadCrashReport } from '../service/crashLog';
import ErrorDetails from '../components/ErrorDetails';
import InboxProtection, { type InboxActions } from '../components/InboxProtection';
import type { Account } from '../service/Messenger';

type Props = {
  account: Account | null;
  inboxActions: InboxActions;
  lastError: string;
  onClearError: () => void;
  onError: (operation: string, error: unknown) => void;
  themePreference: ThemePreference;
  onChangeTheme: (preference: ThemePreference) => Promise<void>;
  onBack: () => void;
  notifications?: { enabled: boolean; error: string; onEnable: () => Promise<void> };
};

const SERVER_CHECK_INTERVAL_MS = 15000;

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
      <TouchableOpacity
        accessibilityRole="button"
        disabled={checking}
        onPress={() => setRefresh((value) => value + 1)}
        style={[styles.secondaryBtn, styles.rowGap]}
      >
        <Text style={styles.secondaryText}>{checking ? 'Checking now…' : 'Check now'}</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function SettingsView({ account, inboxActions, lastError, onClearError, onError, themePreference, onChangeTheme, onBack, notifications }: Props) {
  const mode = useTheme();
  const colors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [baseUrl, setBaseUrl] = useState(getApiUrl);
  const [url, setUrl] = useState(baseUrl);
  const [saved, setSaved] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const [crashReport, setCrashReport] = useState('');
  const { appVersion, appBuildNumber, appId } = getAppStats();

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
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity accessibilityLabel="Back" accessibilityRole="button" onPress={onBack} style={styles.backBtn} activeOpacity={0.7}>
          <Ionicons name="arrow-back" size={24} color={colors.onSurface} />
        </TouchableOpacity>
        <Text style={styles.title}>Settings</Text>
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        <Text style={styles.sectionLabel}>Appearance</Text>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Color mode</Text>
          <View style={styles.buttonRow}>
            {(['system', 'light', 'dark'] as const).map((option) => (
              <TouchableOpacity
                key={option}
                accessibilityRole="radio"
                accessibilityState={{ checked: themePreference === option, disabled: savingTheme }}
                disabled={savingTheme}
                style={[styles.themeOption, themePreference === option ? styles.themeOptionActive : styles.themeOptionInactive]}
                onPress={() => void changeTheme(option)}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  style={themePreference === option ? styles.primaryText : styles.secondaryText}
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

        {account && (
          <>
            <Text style={styles.sectionLabel}>Account</Text>
            <View style={styles.card}>
              <Text style={styles.rowLabel}>Username</Text>
              <Text selectable style={styles.rowValue}>{account.username}</Text>
            </View>
          </>
        )}

        {account && !savingUrl && (
          <>
            <Text style={styles.sectionLabel}>Inbox protection</Text>
            <View style={styles.card}>
              <InboxProtection key={`${baseUrl}:${account.userId}`} actions={inboxActions} />
            </View>
          </>
        )}

        {notifications && (
          <>
            <Text style={styles.sectionLabel}>Notifications</Text>
            <View style={styles.card}>
              <Text style={styles.rowValueSmall}>Alerts never show the sender or message text.</Text>
              {notifications.enabled && !notifications.error ? (
                <Text style={[styles.rowLabel, styles.rowGap]}>Enabled on this device</Text>
              ) : (
                <TouchableOpacity
                  style={[styles.secondaryBtn, styles.rowGap]}
                  disabled={enabling}
                  onPress={async () => {
                    setEnabling(true);
                    try {
                      await notifications.onEnable();
                    } finally {
                      setEnabling(false);
                    }
                  }}
                >
                  <Text style={styles.secondaryText}>{enabling ? 'Enabling...' : 'Enable notifications'}</Text>
                </TouchableOpacity>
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
          <View style={styles.buttonRow}>
            <TouchableOpacity style={styles.primaryBtn} disabled={savingUrl} onPress={() => void save(url)} activeOpacity={0.85}>
              <Text style={styles.primaryText}>{savingUrl ? 'Saving…' : saved ? 'Saved ✓' : 'Save'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.secondaryBtn} disabled={savingUrl} onPress={() => void save('')} activeOpacity={0.85}>
              <Text style={styles.secondaryText}>Reset</Text>
            </TouchableOpacity>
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
            <TouchableOpacity onPress={onClearError} style={styles.rowGap}>
              <Text style={styles.link}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last crash (previous runs)</Text>
          {crashReport ? <ErrorDetails source="crash" details={crashReport} onError={onError} /> : <Text style={styles.rowValueSmall}>None</Text>}
          {!!crashReport && (
            <TouchableOpacity
              onPress={() => clearCrashReport().then(() => setCrashReport('')).catch((e: unknown) => onError('Clear crash report', e))}
              style={styles.rowGap}
            >
              <Text style={styles.link}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const THEME_LABELS: Record<ThemePreference, string> = { system: 'System', light: 'Light', dark: 'Dark' };

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surface },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 24, fontFamily: LucidFonts.manropeSemiBold, color: LucidColors.onSurface },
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
  rowLabel: { fontSize: 12, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant },
  rowGap: { marginTop: 12 },
  rowValue: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 2 },
  rowValueSmall: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, marginTop: 2 },
  error: { color: LucidColors.errorText },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 8,
    fontSize: 14,
    fontFamily: LucidFonts.interRegular,
    color: LucidColors.onSurface,
  },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  primaryBtn: {
    flex: 1,
    backgroundColor: LucidColors.primaryDim,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: LucidColors.onAction, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  themeOption: {
    flex: 1,
    minWidth: 0,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeOptionActive: { backgroundColor: LucidColors.primaryDim },
  themeOptionInactive: { backgroundColor: LucidColors.surfaceContainerHigh },
  secondaryBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  secondaryText: { color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
  hint: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, marginTop: 10 },
  link: { color: LucidColors.primary, fontFamily: LucidFonts.interMedium, fontSize: 13 },
}));
