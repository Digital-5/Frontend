import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, useWindowDimensions, View } from 'react-native';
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
import BlockedContacts, { type BlockedContactsActions } from '../components/BlockedContacts';
import ErrorDetails from '../components/ErrorDetails';
import Icon from '../components/Icon';
import InboxProtection, { type InboxActions } from '../components/InboxProtection';
import Invitations, { type InvitationActions } from '../components/Invitations';
import ScreenHeader from '../components/ScreenHeader';
import type { Account } from '../service/Messenger';
import type { NotificationPermissionState } from '../service/Notifications';
import type { ScreenSecuritySetting } from './useScreenSecurity';

type Props = {
  account: Account | null;
  inboxActions: InboxActions;
  blockedActions?: BlockedContactsActions;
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
  notifications?: {
    enabled: boolean;
    error: string;
    onEnable: () => Promise<void>;
    permission?: NotificationPermissionState;
    onOpenSettings?: () => void;
  };
  verboseDeliveryLabels?: boolean;
  onChangeVerboseDeliveryLabels?: (enabled: boolean) => void | Promise<void>;
};

const SERVER_CHECK_INTERVAL_MS = 15000;

function SectionHeading({ children }: { children: string }) {
  const styles = useStyles();
  const webHeading = Platform.OS === 'web' ? { 'aria-level': 2 } : undefined;
  return <Text accessibilityRole="header" {...webHeading} style={styles.sectionLabel}>{children}</Text>;
}

type SettingsSwitchProps = {
  value: boolean;
  disabled?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
  accessibilityState: { checked: boolean; disabled?: boolean };
  onValueChange: (next: boolean) => void;
  onToggle: () => void;
  trackTestID?: string;
  thumbTestID?: string;
};

function SettingsSwitch({
  value,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  onValueChange,
  onToggle,
  trackTestID,
  thumbTestID,
}: SettingsSwitchProps) {
  const styles = useStyles();
  const [isFocused, setFocused] = useState(false);

  if (Platform.OS === 'ios') {
    return (
      <Pressable
        accessible
        accessibilityRole="switch"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={accessibilityState}
        disabled={disabled}
        onPress={onToggle}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.switchFrame, styles.iosSwitchButton, isFocused && styles.switchFocused]}
      >
        <View pointerEvents="none" aria-hidden style={[styles.switchFace, disabled && styles.switchDisabled]}>
          <View testID={trackTestID} style={[styles.switchTrack, value && styles.switchTrackOn]}>
            <View testID={thumbTestID} style={[styles.switchThumb, value && styles.switchThumbOn]} />
          </View>
        </View>
      </Pressable>
    );
  }

  const nativeSwitchProps = Platform.OS === 'web'
    ? undefined
    : { accessible: true, focusable: true, accessibilityRole: 'switch' as const };

  return (
    <View style={[styles.switchFrame, isFocused && styles.switchFocused]}>
      <Switch
        {...nativeSwitchProps}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={accessibilityState}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.securitySwitch}
      />
      {/* Keep native input and accessibility, but avoid Android's multiply tint and overhanging thumb. */}
      <View pointerEvents="none" aria-hidden style={[styles.switchFace, disabled && styles.switchDisabled]}>
        <View testID={trackTestID} style={[styles.switchTrack, value && styles.switchTrackOn]}>
          <View testID={thumbTestID} style={[styles.switchThumb, value && styles.switchThumbOn]} />
        </View>
      </View>
    </View>
  );
}

function ScreenSecurityCard({ enabled, onChange }: ScreenSecuritySetting) {
  const styles = useStyles();
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const displayEnabled = optimisticEnabled ?? enabled;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const displayEnabledRef = useRef(displayEnabled);
  if (optimisticEnabled === null) displayEnabledRef.current = enabled;
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const change = async (next: boolean) => {
    if (next === displayEnabledRef.current) return;
    const seq = ++seqRef.current;
    displayEnabledRef.current = next;
    setOptimisticEnabled(next);
    setFailed(false);
    try {
      await onChange(next);
      if (mountedRef.current && seqRef.current === seq) {
        setOptimisticEnabled(null);
      }
    } catch {
      if (seqRef.current === seq) {
        displayEnabledRef.current = enabledRef.current;
        if (mountedRef.current) {
          setOptimisticEnabled(null);
          setFailed(true);
        }
      }
    }
  };

  return (
    <>
      <SectionHeading>Privacy</SectionHeading>
      <View style={[styles.card, styles.privacyCard]}>
        <View style={styles.switchRow}>
          <Text accessible={false} style={[styles.rowValue, styles.switchLabel]}>Screen security</Text>
          <SettingsSwitch
            value={displayEnabled}
            accessibilityLabel="Screen security"
            accessibilityHint="Controls screenshots, screen recordings, and app-switcher previews for the chat list and signed-out settings. Sensitive screens stay protected."
            accessibilityState={{ checked: displayEnabled }}
            onValueChange={(next) => void change(next)}
            onToggle={() => void change(!displayEnabledRef.current)}
            trackTestID="security-track"
            thumbTestID="security-thumb"
          />
        </View>
        <Text
          testID="screen-security-status"
          accessibilityRole={failed ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={[styles.switchStatus, !failed && styles.switchStatusIdle, failed && styles.error]}
        >
          {failed ? 'Could not save screen security. Try again.' : ''}
        </Text>
        <Text style={styles.privacyText}>
          Block screenshots, screen recordings and app-switcher previews across D5 on this device where supported.
        </Text>
        <Text style={styles.privacyText}>
          Turning this off allows capture of the chat list and signed-out settings only. Sign-up, account settings, invite codes, device transfer, identity verification and chats stay protected.
        </Text>
      </View>
    </>
  );
}

function ServerStatus({ baseUrl }: { baseUrl: string }) {
  const styles = useStyles();
  const [last, setLast] = useState<{ url: string; result: ServerCheck }>();
  const result = last?.url === baseUrl ? last.result : undefined;
  const [manual, setManual] = useState(false);
  const checkNow = useRef<() => void>(() => {});

  useEffect(() => {
    let active = true;
    let running = false;
    const run = async () => {
      if (!active || running) return;
      running = true;
      const next = await checkServer(baseUrl);
      if (active) {
        setLast({ url: baseUrl, result: next });
        setManual(false);
      }
      running = false;
    };
    // A tap during a background check joins that check rather than starting a second one.
    checkNow.current = () => {
      setManual(true);
      void run();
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
  }, [baseUrl]);

  return (
    <View style={styles.card}>
      <Text style={styles.rowLabel}>Server status</Text>
      <Text accessibilityLiveRegion={result ? 'polite' : 'none'} style={styles.rowValue}>
        {result?.state ?? 'Checking…'}
      </Text>
      <Text selectable style={styles.rowValueSmall}>{baseUrl}</Text>
      <View style={styles.rowGap}>
        <ActionButton variant="secondary" icon="refresh" busy={!result || manual} deferBusyFeedback label="Check now"
          onPress={() => checkNow.current()} />
      </View>
      {result && (
        <Text style={styles.hint}>
          {result.httpStatus ? `HTTP ${result.httpStatus} · ` : ''}
          {result.readiness ? `${result.readiness} · ` : ''}
          {result.durationMs} ms · Checked at {new Date(result.checkedAt).toLocaleTimeString()}
        </Text>
      )}
      {!!result?.details && <ErrorDetails source="server" label="server error" details={result.details} />}
    </View>
  );
}

function VerboseDeliveryCard({
  enabled,
  onChange,
  onError,
}: {
  enabled: boolean;
  onChange?: (enabled: boolean) => void | Promise<void>;
  onError: (operation: string, error: unknown) => void;
}) {
  const styles = useStyles();
  const [optimisticEnabled, setOptimisticEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const isDisabled = !onChange;
  const displayEnabled = optimisticEnabled ?? enabled;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const displayEnabledRef = useRef(displayEnabled);
  if (optimisticEnabled === null) displayEnabledRef.current = enabled;
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const change = async (next: boolean) => {
    if (!onChange || next === displayEnabledRef.current) return;
    const seq = ++seqRef.current;
    displayEnabledRef.current = next;
    setOptimisticEnabled(next);
    setFailed(false);
    try {
      await onChange(next);
      if (mountedRef.current && seqRef.current === seq) {
        setOptimisticEnabled(null);
      }
    } catch (e) {
      if (seqRef.current === seq) {
        displayEnabledRef.current = enabledRef.current;
        if (mountedRef.current) {
          setOptimisticEnabled(null);
          setFailed(true);
        }
        onError('Save diagnostics setting', e);
      }
    }
  };

  return (
    <View style={[styles.card, styles.privacyCard]}>
      <View style={styles.switchRow}>
        <Text accessible={false} style={[styles.rowValue, styles.switchLabel]}>
          Show verbose delivery status labels
        </Text>
        <SettingsSwitch
          value={displayEnabled}
          disabled={isDisabled}
          accessibilityLabel="Show verbose delivery status labels"
          accessibilityState={{ checked: displayEnabled, disabled: isDisabled }}
          onValueChange={(next) => void change(next)}
          onToggle={() => void change(!displayEnabledRef.current)}
        />
      </View>
      <Text
        testID="verbose-delivery-status"
        accessibilityRole={failed ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={[styles.switchStatus, !failed && styles.switchStatusIdle, failed && styles.error]}
      >
        {failed ? 'Could not save diagnostics setting.' : ''}
      </Text>
    </View>
  );
}

export default function SettingsView({
  account, inboxActions, blockedActions, lastError, onClearError, onError, themePreference, onChangeTheme, onBack,
  screenSecurity, notifications, invitationActions, onActivateAccount, isRestricted, onServerChange,
  verboseDeliveryLabels = false, onChangeVerboseDeliveryLabels,
}: Props) {
  const mode = useTheme();
  const colors = palettes[mode];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { width, fontScale = 1 } = useWindowDimensions();
  const stackOptions = width - 72 < 3 * 76 * Math.max(fontScale, 1) + 16;
  const [baseUrl, setBaseUrl] = useState(getApiUrl);
  const [url, setUrl] = useState(baseUrl);
  const urlInput = useRef<TextInput>(null);
  const selectionStart = useRef<number | null>(null);
  const [urlNotice, setUrlNotice] = useState<{ text: string; error?: boolean }>();
  const [urlAction, setUrlAction] = useState<'save' | 'reset'>();
  const savingUrl = !!urlAction;
  const writing = useRef(false);
  const [optimisticTheme, setOptimisticTheme] = useState<ThemePreference | null>(null);
  const activeTheme = optimisticTheme ?? themePreference;
  const themePreferenceRef = useRef(themePreference);
  themePreferenceRef.current = themePreference;
  const activeThemeRef = useRef(activeTheme);
  if (optimisticTheme === null) activeThemeRef.current = themePreference;
  const themeSeq = useRef(0);
  const mountedRef = useRef(true);
  const [themeError, setThemeError] = useState('');
  const [enabling, setEnabling] = useState(false);
  const enablingRef = useRef(false);
  const [crashReport, setCrashReport] = useState('');
  const [clearingCrash, setClearingCrash] = useState(false);
  const clearingCrashRef = useRef(false);
  const [crashClearError, setCrashClearError] = useState('');
  const [blockedRefreshSignal, setBlockedRefreshSignal] = useState(0);
  const { appVersion, appBuildNumber, appId } = getAppStats();
  const hasServerAccess = !!account && !isRestricted;
  const invitations = hasServerAccess && !onActivateAccount ? invitationActions : undefined;
  const syncedInboxActions = useMemo<InboxActions>(() => ({
    ...inboxActions,
    onBlock: async (id: string) => {
      await inboxActions.onBlock(id);
      setBlockedRefreshSignal((n) => n + 1);
    },
  }), [inboxActions]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    loadCrashReport().then(setCrashReport).catch((e: unknown) => onError('Load crash report', e));
  }, [onError]);

  const save = async (action: 'save' | 'reset') => {
    if (writing.current) return;
    urlInput.current?.blur();
    writing.current = true;
    setUrlAction(action);
    setUrlNotice(undefined);
    try {
      const applied = await setApiUrl(action === 'reset' ? '' : url);
      setBaseUrl(applied);
      setUrl(applied);
      setUrlNotice({ text: action === 'reset' ? 'Default URL restored.' : 'Server URL saved.' });
      if (applied !== baseUrl) onServerChange?.();
    } catch (e) {
      onError('Save server URL', e);
      setUrlNotice({ text: `Could not save server URL. ${errorText(e)}`, error: true });
    } finally {
      writing.current = false;
      setUrlAction(undefined);
    }
  };

  const changeTheme = async (nextPreference: ThemePreference) => {
    urlInput.current?.blur();
    if (nextPreference === activeThemeRef.current) return;
    const seq = ++themeSeq.current;
    activeThemeRef.current = nextPreference;
    setOptimisticTheme(nextPreference);
    setThemeError('');
    try {
      await onChangeTheme(nextPreference);
      if (mountedRef.current && themeSeq.current === seq) {
        setOptimisticTheme(null);
      }
    } catch (e) {
      if (themeSeq.current === seq) {
        activeThemeRef.current = themePreferenceRef.current;
        if (mountedRef.current) setOptimisticTheme(null);
        onError('Save appearance', e);
        if (mountedRef.current) setThemeError(`Could not save appearance. ${errorText(e)}`);
      }
    }
  };

  const enableNotifications = async () => {
    if (!notifications || enablingRef.current) return;
    enablingRef.current = true;
    setEnabling(true);
    try {
      await notifications.onEnable();
    } finally {
      enablingRef.current = false;
      setEnabling(false);
    }
  };

  const clearCrash = async () => {
    if (clearingCrashRef.current) return;
    clearingCrashRef.current = true;
    setClearingCrash(true);
    setCrashClearError('');
    try {
      await clearCrashReport();
      setCrashReport('');
    } catch (e) {
      onError('Clear crash report', e);
      setCrashClearError(`Could not clear crash report. ${errorText(e)}`);
    } finally {
      clearingCrashRef.current = false;
      setClearingCrash(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.container, { paddingLeft: insets.left ?? 0, paddingRight: insets.right ?? 0 }]}
      onTouchEnd={event => {
        // Android Back can hide the keyboard without blurring the field.
        if (event.target !== urlInput.current) urlInput.current?.blur();
      }}
    >
      <ScreenHeader title="Settings" onBack={onBack} />

      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      >
        <SectionHeading>Appearance</SectionHeading>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Color mode</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Color mode"
            style={[styles.options, stackOptions && styles.stackedOptions]}
          >
            {(['system', 'light', 'dark'] as const).map((option) => (
              <TouchableOpacity
                key={option}
                accessibilityRole="radio"
                aria-checked={activeTheme === option}
                accessibilityState={{ checked: activeTheme === option }}
                style={[styles.themeOption, activeTheme === option ? styles.themeOptionActive : styles.themeOptionInactive]}
                onPress={() => void changeTheme(option)}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  style={activeTheme === option ? styles.selectedOptionText : styles.optionText}
                >
                  {THEME_LABELS[option]}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          {activeTheme === 'system' && (
            <Text style={styles.hint}>Currently: {THEME_LABELS[mode]}</Text>
          )}
          <Text
            testID="theme-save-error"
            accessibilityRole={themeError ? 'alert' : undefined}
            accessibilityLiveRegion="polite"
            style={[styles.rowValueSmall, styles.error]}
          >
            {themeError}
          </Text>
        </View>

        {screenSecurity && <ScreenSecurityCard {...screenSecurity} />}

        {hasServerAccess && (
          <>
            <SectionHeading>Inbox protection</SectionHeading>
            <View style={styles.card}>
              <InboxProtection key={`${baseUrl}:${account.userId}`} actions={syncedInboxActions} />
            </View>
            {blockedActions && (
              <>
                <SectionHeading>Blocked contacts</SectionHeading>
                <View style={styles.card}>
                  <BlockedContacts
                    key={`${baseUrl}:${account.userId}`}
                    actions={blockedActions}
                    refreshSignal={blockedRefreshSignal}
                  />
                </View>
              </>
            )}
          </>
        )}

        <SectionHeading>Server</SectionHeading>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Backend base URL</Text>
          <TextInput
            ref={urlInput}
            keyboardAppearance={mode}
            accessibilityLabel="Backend base URL"
            style={styles.input}
            value={url}
            onSelectionChange={({ nativeEvent: { selection } }) => {
              selectionStart.current = selection.start === selection.end ? null : selection.start;
            }}
            onBlur={() => {
              const start = selectionStart.current;
              if (Platform.OS === 'android' && start !== null) urlInput.current?.setSelection(start, start);
              selectionStart.current = null;
            }}
            onChangeText={(value) => { setUrl(value); setUrlNotice(undefined); }}
            editable={!savingUrl}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="done"
            placeholder={DEFAULT_API_URL}
            placeholderTextColor={colors.onSurfaceVariant}
          />
          <View style={styles.rowGap}>
            <ActionRow>
              <ActionButton label="Save" disabled={savingUrl} busy={urlAction === 'save'} deferBusyFeedback onPress={() => void save('save')} />
              <ActionButton label="Reset" variant="secondary" disabled={savingUrl} busy={urlAction === 'reset'} deferBusyFeedback onPress={() => void save('reset')} />
            </ActionRow>
          </View>
          <Text accessibilityLiveRegion="polite" style={[styles.urlNotice, urlNotice?.error && styles.error]}>
            {urlNotice?.text ?? ' '}
          </Text>
          <Text style={styles.rowLabel}>Default: {DEFAULT_API_URL}</Text>
        </View>

        {account && (
          <>
            <SectionHeading>Account</SectionHeading>
            <View style={styles.card}>
              <Text style={styles.rowLabel}>Username</Text>
              <Text selectable style={styles.rowValue}>{account.username}</Text>
              {invitations && (
                <View accessible accessibilityLabel="Verified account" style={styles.verified}>
                  <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
                    <Icon name="verify" size={17} color={colors.primary} />
                  </View>
                  <Text style={styles.verifiedText}>Verified account</Text>
                </View>
              )}
              {onActivateAccount && (
                <View style={styles.activation}>
                  <Text style={styles.rowValueSmall}>Activate your account with an invite code to keep using D5.</Text>
                  <ActionButton label="Activate account" onPress={onActivateAccount} />
                </View>
              )}
            </View>
            {invitations && (
              <>
                <SectionHeading>Invitations</SectionHeading>
                <View style={styles.card}>
                  <Invitations key={`${baseUrl}:${account.userId}`} actions={invitations} />
                </View>
              </>
            )}
          </>
        )}

        {notifications && hasServerAccess && (() => {
          const permission = notifications.permission;
          const isBlocked = permission === 'blocked';
          const isReady = notifications.enabled && !notifications.error && (!permission || permission === 'enabled');
          const isRegistrationFailed = permission === 'enabled' && !isReady;
          const openNotificationSettings = notifications.onOpenSettings
            ?? (() => { void Linking?.openSettings?.()?.catch((e: unknown) => onError('Open notification settings', e)); });
          return (
            <>
              <SectionHeading>Notifications</SectionHeading>
              <View style={styles.card}>
                <Text style={styles.rowValueSmall}>Alerts never show the sender or message text.</Text>
                {isBlocked ? (
                  <>
                    <Text style={[styles.rowLabel, styles.rowGap]}>
                      Notifications are blocked in device settings.
                    </Text>
                    <View style={styles.rowGap}>
                      <ActionButton
                        label="Open settings"
                        variant="secondary"
                        onPress={openNotificationSettings}
                      />
                    </View>
                  </>
                ) : isRegistrationFailed ? (
                  <>
                    <Text style={[styles.rowLabel, styles.rowGap]}>
                      Notifications are allowed, but registration failed.
                    </Text>
                    <View style={styles.rowGap}>
                      <ActionButton
                        label="Retry registration"
                        variant="secondary"
                        busy={enabling}
                        onPress={() => void enableNotifications()}
                      />
                    </View>
                  </>
                ) : isReady ? (
                  <Text style={[styles.rowLabel, styles.rowGap]}>Enabled on this device</Text>
                ) : (
                  <View style={styles.rowGap}>
                    <ActionButton
                      label="Enable notifications"
                      variant="secondary"
                      busy={enabling}
                      onPress={() => void enableNotifications()}
                    />
                  </View>
                )}
                {/* Keep the live region mounted so failures update its contents in place. */}
                <Text
                  accessibilityLiveRegion={Platform.OS === 'android' ? 'polite' : undefined}
                  aria-live={Platform.OS === 'web' ? 'polite' : undefined}
                  style={[styles.rowValueSmall, styles.error]}
                >
                  {notifications.error}
                </Text>
              </View>
            </>
          );
        })()}

        <SectionHeading>Developer diagnostics</SectionHeading>
        <ServerStatus baseUrl={baseUrl} />
        <View style={styles.card}>
          <Text style={styles.rowLabel}>App build</Text>
          <Text selectable style={styles.rowValueSmall}>
            {`${appVersion ?? 'Unknown version'}${appBuildNumber ? ` (${appBuildNumber})` : ''} · ${__DEV__ ? 'Development' : 'Release'}`}
          </Text>
          {!!appId && <Text selectable style={styles.rowValueSmall}>{appId}</Text>}
        </View>
        <VerboseDeliveryCard
          enabled={verboseDeliveryLabels}
          onChange={onChangeVerboseDeliveryLabels}
          onError={onError}
        />
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last app error (this session)</Text>
          {lastError ? <ErrorDetails label="app error" details={lastError} onError={onError} /> : <Text style={styles.rowValueSmall}>None</Text>}
          {!!lastError && (
            <ActionButton label="Clear error" variant="link" onPress={onClearError} />
          )}
        </View>
        <View style={styles.card}>
          <Text style={styles.rowLabel}>Last crash (previous runs)</Text>
          {crashReport ? <ErrorDetails source="crash" label="crash report" details={crashReport} onError={onError} /> : <Text style={styles.rowValueSmall}>None</Text>}
          {!!crashReport && (
            <ActionButton
              label="Clear crash report"
              variant="link"
              busy={clearingCrash}
              onPress={() => void clearCrash()}
            />
          )}
          <Text
            accessibilityRole={crashClearError ? 'alert' : undefined}
            accessibilityLiveRegion="polite"
            style={[styles.rowValueSmall, styles.error]}
          >
            {crashClearError}
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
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
  switchStatus: { ...LucidTypeScale.bodyMd, color: LucidColors.onSurfaceVariant },
  switchStatusIdle: { height: 0 },
  switchRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  switchLabel: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  switchFrame: { borderRadius: 14, borderWidth: 2, borderColor: LucidColors.surfaceContainerLow, paddingHorizontal: 4, overflow: 'hidden' },
  iosSwitchButton: { minWidth: 60, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  switchFocused: { borderColor: LucidColors.primary },
  securitySwitch: { minWidth: 52, minHeight: 48 },
  switchFace: {
    ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center',
    backgroundColor: LucidColors.surfaceContainerLow, borderRadius: 12,
  },
  switchDisabled: { opacity: 0.5 },
  switchTrack: {
    width: 48, height: 28, padding: 3, borderRadius: 14, borderWidth: 1,
    alignItems: 'flex-start', justifyContent: 'center',
    backgroundColor: LucidColors.surfaceContainerHigh, borderColor: LucidColors.outline,
  },
  switchTrackOn: { alignItems: 'flex-end', backgroundColor: LucidColors.primaryDim, borderColor: LucidColors.primaryDim },
  switchThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: LucidColors.onSurfaceVariant },
  switchThumbOn: { backgroundColor: LucidColors.onAction },
  rowLabel: { fontSize: 12, fontFamily: LucidFonts.interMedium, color: LucidColors.onSurfaceVariant },
  rowGap: { marginTop: 12 },
  rowValue: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, marginTop: 2 },
  rowValueSmall: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface, marginTop: 2 },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  verifiedText: { flexShrink: 1, fontSize: 13, fontFamily: LucidFonts.interMedium, color: LucidColors.primary },
  urlNotice: { ...LucidTypeScale.bodyMdMedium, minHeight: 20, color: LucidColors.primary, marginTop: 8, marginBottom: 4 },
  activation: { gap: 12, marginTop: 12 },
  error: { color: LucidColors.errorText },
  input: {
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: LucidColors.outline,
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
