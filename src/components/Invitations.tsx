import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Platform, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ApiError } from '../service/api';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { themedStyles, useTheme } from '../theme/useTheme';
import ActionButton, { ActionRow } from './ActionButton';
import Icon from './Icon';

type Invitation = { inviteCode: string; expiresAt: number };
type DisplayedInvitation = Invitation & { created: boolean };
export type InvitationActions = {
  onLoad: () => Promise<Invitation | null>;
  onCreate: () => Promise<Invitation>;
  onCancel: () => Promise<void>;
};

const errorMessages = {
  load: 'Could not load the invitation. Try again.',
  create: 'Could not create an invitation. Try again.',
  cancel: 'Could not cancel the invitation. Try again.',
  copy: 'Could not copy the code. Try Share instead.',
  share: 'Could not share the code. Try Copy instead.',
};
type Operation = keyof typeof errorMessages;
type Notice = { text: string; tone?: 'info' | 'error' | 'copied' };
const hasExpired = (invite: Invitation) => invite.expiresAt <= Date.now();

export default function Invitations({ actions: { onLoad, onCreate, onCancel }, disabled = false }: {
  actions: InvitationActions; disabled?: boolean;
}) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const webHeading = Platform.OS === 'web' ? { 'aria-level': 3 } : undefined;
  // An unknown local invitation must not be overwritten without confirmation.
  const [invite, setInvite] = useState<DisplayedInvitation | null>();
  const [isConfirming, setIsConfirming] = useState(false);
  const [pending, setPending] = useState<Operation | null>('load');
  const [notice, setNotice] = useState<Notice | null>(null);
  const active = useRef<{ id: symbol; operation: Operation } | null>(null);
  const locked = disabled || !!pending;
  const deferBusy = !disabled && !!pending;
  const [codeOpacity] = useState(() => new Animated.Value(1));
  const [reduceMotion, setReduceMotion] = useState(true);
  const shownInvite = useRef<DisplayedInvitation | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    let changed = false;
    const listener = AccessibilityInfo?.addEventListener('reduceMotionChanged', value => {
      changed = true;
      setReduceMotion(value);
    });
    void AccessibilityInfo?.isReduceMotionEnabled().then(value => {
      if (active && !changed) setReduceMotion(value);
    }, () => { /* Stay static if the preference is unavailable. */ });
    return () => { active = false; listener?.remove(); };
  }, []);

  useLayoutEffect(() => {
    const firstDisplay = shownInvite.current !== invite;
    shownInvite.current = invite;
    // Consume the reveal even if skipped; enabling motion or returning to the app must not replay it.
    if (!firstDisplay || !invite?.created || disabled || reduceMotion || AppState.currentState !== 'active' || hasExpired(invite)) return;

    codeOpacity.setValue(0.8);
    const reveal = Animated.timing(codeOpacity, {
      toValue: 1, duration: 180, easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    let active = true;
    let listener: ReturnType<typeof AppState.addEventListener> | null = null;
    const removeListener = () => {
      listener?.remove();
      listener = null;
    };
    const finish = () => {
      removeListener();
      if (!active) return;
      active = false;
      reveal.stop();
      codeOpacity.setValue(1);
    };
    listener = AppState.addEventListener('change', state => {
      if (state !== 'active') finish();
    });
    reveal.start((result) => {
      removeListener();
      if (!active) return;
      active = false;
      if (!result?.finished) codeOpacity.setValue(1);
    });
    return finish;
  }, [codeOpacity, disabled, invite, reduceMotion]);

  const expire = useCallback((forceNotice = false) => {
    setInvite(null);
    setIsConfirming(false);
    if (!forceNotice && active.current?.operation === 'create') return;
    active.current = null;
    setPending(null);
    setNotice({ text: 'Invitation expired.', tone: 'info' });
  }, []);

  const run = useCallback(async (operation: Operation, current?: Invitation) => {
    if (active.current) return;
    if (current && hasExpired(current)) return expire();
    const request = Symbol();
    active.current = { id: request, operation };
    setPending(operation);
    setIsConfirming(false);
    setNotice(null);
    try {
      if (operation === 'load' || operation === 'create') {
        if (operation === 'load') setInvite(undefined);
        const next = await (operation === 'load' ? onLoad() : onCreate());
        if (active.current?.id !== request) return;
        if (next && hasExpired(next)) return expire(true);
        setNotice(null);
        setInvite(next && {
          inviteCode: next.inviteCode, expiresAt: next.expiresAt, created: operation === 'create',
        });
      } else if (operation === 'cancel') {
        await onCancel();
        if (active.current?.id !== request) return;
        setInvite(null);
        setNotice({ text: 'Invitation cancelled.', tone: 'info' });
      } else if (operation === 'copy' && current) {
        const copied = await Clipboard.setStringAsync(current.inviteCode);
        if (active.current?.id !== request) return;
        if (hasExpired(current)) return expire();
        setNotice(copied ? { text: 'Code copied.', tone: 'copied' } : { text: errorMessages.copy, tone: 'error' });
      } else if (operation === 'share' && current) {
        await Share.share({ message: current.inviteCode });
      }
    } catch (error) {
      if (active.current?.id !== request) return;
      if (current && hasExpired(current)) {
        if (operation !== 'create') return expire();
        setInvite(null);
        setIsConfirming(false);
      }
      const limited = error instanceof ApiError && error.status === 429;
      setNotice({ text: limited ? 'Invitation limit reached. Try again later.' : errorMessages[operation], tone: 'error' });
    } finally {
      if (active.current?.id === request) {
        active.current = null;
        setPending(null);
      }
    }
  }, [expire, onLoad, onCreate, onCancel]);

  useEffect(() => {
    void run('load');
    return () => { active.current = null; };
  }, [run]);

  useEffect(() => {
    if (notice?.tone !== 'copied') return;
    const timer = setTimeout(() => setNotice(current => current === notice ? null : current), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!invite) return;
    let timer: ReturnType<typeof setTimeout>;
    const checkExpiry = () => {
      clearTimeout(timer);
      const remaining = invite.expiresAt - Date.now();
      if (remaining > 0) timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
      else expire();
    };
    checkExpiry();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') checkExpiry();
    });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [expire, invite]);

  return (
    <View style={styles.panel}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" {...webHeading} style={styles.title}>Invite someone</Text>
        <Text textBreakStrategy="balanced" style={styles.text}>Share with one person you trust.</Text>
      </View>
      {invite === null && (
        <View style={styles.details}>
          <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
            <Icon name="clock" size={18} color={colors.primary} />
          </View>
          <Text textBreakStrategy="balanced" style={styles.validity}>One use. Expires in 7 days.</Text>
        </View>
      )}
      {invite && (
        <View style={styles.codeArea}>
          <Text style={styles.codeLabel}>Single-use code</Text>
          <Animated.Text selectable={false} textBreakStrategy="balanced" style={[styles.code, { opacity: codeOpacity }]}>
            {invite.inviteCode}
          </Animated.Text>
          <Text textBreakStrategy="balanced" style={styles.expiry}>Expires {new Date(invite.expiresAt).toLocaleString()}</Text>
        </View>
      )}
      {pending === 'load' && (
        <Text style={styles.text}>Loading invitation…</Text>
      )}
      <Text
        testID="invitations-notice"
        accessibilityRole={notice?.tone === 'error' ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={[
          styles.notice,
          notice?.tone === 'error' && styles.error,
          notice?.tone === 'copied' && styles.success,
        ]}
      >
        {notice?.text ?? ''}
      </Text>
      {invite === undefined && !pending && (
        <ActionButton label="Retry" variant="secondary" disabled={disabled} onPress={() => void run('load')} />
      )}
      {invite === null && (
        <ActionButton label="Create invite code" icon="add" disabled={locked} busy={pending === 'create'}
          onPress={() => void run('create')} />
      )}
      {invite && (isConfirming || pending === 'create' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.warning}>
            The current code will stay valid until someone uses it or it expires. This device can only cancel the most recent invitation.
          </Text>
          <ActionRow minActionWidth={184}>
            <ActionButton label="Keep current code" variant="secondary" disabled={locked} onPress={() => setIsConfirming(false)} />
            <ActionButton label="Create new code" disabled={locked} busy={pending === 'create'} deferBusyFeedback={deferBusy}
              onPress={() => void run('create', invite)} />
          </ActionRow>
        </>
      ) : (
        <View style={styles.actions}>
          <ActionRow minActionWidth={112}>
            <ActionButton label="Share" accessibilityLabel="Share code" accessibilityUserInputLabels={['Share', 'Share code']}
              icon="share" disabled={locked} busy={pending === 'share'}
              onPress={() => void run('share', invite)} />
            <ActionButton label="Copy" accessibilityLabel="Copy code" accessibilityUserInputLabels={['Copy', 'Copy code']}
              icon={notice?.tone === 'copied' ? 'checkmark-single' : 'copy'}
              variant="secondary" disabled={locked} busy={pending === 'copy'} onPress={() => void run('copy', invite)} />
          </ActionRow>
          <View style={styles.managementActions}>
            <ActionRow minActionWidth={184}>
              <ActionButton label="Create another" variant="link" disabled={locked}
                accessibilityHint="Review before creating a new code."
                onPress={() => {
                  if (hasExpired(invite)) return expire();
                  setNotice(null);
                  setIsConfirming(true);
                }} />
              <ActionButton label="Cancel invitation" variant="danger" disabled={locked} busy={pending === 'cancel'} deferBusyFeedback={deferBusy}
                accessibilityHint="Makes this code unusable."
                onPress={() => void run('cancel', invite)} />
            </ActionRow>
          </View>
        </View>
      ))}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  panel: { gap: 16 },
  heading: { gap: 4 },
  title: { fontFamily: LucidFonts.manropeBold, fontSize: 18, lineHeight: 24, color: colors.onSurface },
  text: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant },
  notice: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant, minHeight: 20 },
  details: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  validity: { ...LucidTypeScale.bodyMdMedium, flexShrink: 1, color: colors.onSurface },
  warning: { ...LucidTypeScale.bodyMdMedium, color: colors.onSurface },
  codeArea: { gap: 8, padding: 12, borderRadius: 14, backgroundColor: colors.surface },
  codeLabel: { ...LucidTypeScale.bodyMdMedium, color: colors.primary, textAlign: 'center' },
  code: {
    alignSelf: 'center', width: '100%', maxWidth: 240, textAlign: 'center', writingDirection: 'ltr',
    fontFamily: LucidFonts.interSemiBold, fontSize: 15, lineHeight: 22, color: colors.onSurface,
  },
  expiry: { fontFamily: LucidFonts.interRegular, fontSize: 13, lineHeight: 18, textAlign: 'center', color: colors.onSurfaceVariant },
  success: { color: colors.tertiaryText },
  error: { color: colors.errorText },
  actions: { gap: 8 },
  managementActions: { paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.outlineVariant },
}));
