import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Linking, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import ActionButton from '../components/ActionButton';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';
import type { IconName } from '../theme/icons';
import { palettes } from '../theme/lucidColors';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { errorText } from '../service/errorDetails';
import * as Messenger from '../service/Messenger';
import type { Account, TransferApproval, TransferStep, TransferTarget } from '../service/Messenger';

type Props = {
  account: Account;
  pendingMove?: TransferApproval;
  onBack: () => void;
  /** The new phone took over: this phone has forgotten the account. */
  onMoved: () => void;
};

type Phase =
  | { name: 'intro'; notice?: string }
  | { name: 'scan' }
  | { name: 'invalidCode' }
  | { name: 'cameraDenied'; canAskAgain: boolean }
  | { name: 'confirm'; target: TransferTarget; safetyCode: string }
  | { name: 'review'; target: TransferTarget; review: Messenger.UnreadableEnvelopes }
  | { name: 'working'; step: TransferStep }
  | { name: 'waiting'; approval: TransferApproval }
  | { name: 'cleaning' | 'cleanupFailed' }
  | { name: 'expired' }
  | { name: 'error'; message: string };

const STEP_TEXT: Record<TransferStep, string> = {
  locking: 'Pausing your account…',
  fetching: 'Fetching your last messages…',
  encrypting: 'Encrypting chats for the new phone…',
  approving: 'Sending encrypted chats…',
};
const POLL_MS = 3000;

/** Old phone: approves moving this account to the phone that shows the QR code. */
export default function TransferSendView({ account, pendingMove, onBack, onMoved }: Props) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>(pendingMove ? { name: 'waiting', approval: pendingMove } : { name: 'intro' });
  const [permission, requestPermission] = useCameraPermissions();
  const [now, setNow] = useState(Date.now());
  const [cancelling, setCancelling] = useState(false);
  const [cancelNotice, setCancelNotice] = useState('');
  const [waitingError, setWaitingError] = useState('');
  const [pollFailed, setPollFailed] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const scanned = useRef(false);
  const scanningRef = useRef(false);
  const scanSeq = useRef(0);
  const mounted = useRef(true);
  const approving = useRef(false);
  const cancellingRef = useRef(false);
  const inFlightPollRef = useRef<Promise<void> | null>(null);
  const checkWaitingRef = useRef<((manual?: boolean, fresh?: boolean) => Promise<void>) | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      scanSeq.current += 1;
    };
  }, []);

  const returnToIntro = () => {
    scanSeq.current += 1;
    scanned.current = false;
    setPhase({ name: 'intro' });
  };

  const busy = phase.name === 'working' || phase.name === 'waiting' ||
    phase.name === 'cleaning' || phase.name === 'cleanupFailed';

  // Leaving now would stop watching for the new phone; use "Cancel move" instead.
  useEffect(() => {
    if (!busy || Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [busy]);

  // After approving: wait until the new phone took over, or the approval expired.
  useEffect(() => {
    if (phase.name !== 'waiting') {
      setPollFailed(false);
      setCheckingNow(false);
      setCancelNotice('');
      setWaitingError('');
      inFlightPollRef.current = null;
      checkWaitingRef.current = null;
      return;
    }
    let active = true;
    let manualWaiters = 0;
    let latestPollSeq = 0;
    inFlightPollRef.current = null;
    setPollFailed(false);
    setCheckingNow(false);
    setCancelNotice('');
    setWaitingError('');
    const approval = phase.approval;
    const check = async (manual = false, fresh = false) => {
      if (!active || cancellingRef.current) return;
      if (!fresh && inFlightPollRef.current) {
        if (!manual) return inFlightPollRef.current;
        manualWaiters++;
        setCheckingNow(true);
        try {
          await inFlightPollRef.current;
        } finally {
          manualWaiters--;
          if (active && manualWaiters === 0) setCheckingNow(false);
        }
        return;
      }
      if (manual) {
        manualWaiters++;
        setCheckingNow(true);
      }
      const seq = ++latestPollSeq;
      const execute = async () => {
        setNow(Date.now());
        try {
          const state = await Messenger.transferState(approval);
          if (!active || seq !== latestPollSeq) return;
          setNow(Date.now());
          setPollFailed(false);
          setWaitingError('');
          if (state === 'moved') setPhase({ name: 'cleaning' });
          else if (state === 'expired') setPhase({ name: 'expired' });
          else setCancelNotice(current => (current ? 'Could not cancel. Try again.' : current));
        } catch {
          // Offline for a moment: keep waiting, the next check decides.
          if (active && seq === latestPollSeq) {
            setNow(Date.now());
            setPollFailed(true);
            setWaitingError('Could not confirm the move. Keeping your chats here and retrying.');
          }
        }
      };
      const run = execute();
      inFlightPollRef.current = run;
      try {
        await run;
      } finally {
        if (inFlightPollRef.current === run) inFlightPollRef.current = null;
        if (manual) {
          manualWaiters--;
          if (active && manualWaiters === 0) setCheckingNow(false);
        }
      }
    };
    checkWaitingRef.current = check;
    const tickTimer = setInterval(() => {
      if (active) setNow(Date.now());
    }, 1000);
    const timer = setInterval(() => void check(), POLL_MS);
    void check();
    return () => {
      active = false;
      inFlightPollRef.current = null;
      checkWaitingRef.current = null;
      clearInterval(tickTimer);
      clearInterval(timer);
    };
  }, [phase]);

  useEffect(() => {
    if (phase.name !== 'cleaning') return;
    let active = true;
    void Messenger.forgetMovedAccount().then(
      () => { if (active) onMoved(); },
      () => { if (active) setPhase({ name: 'cleanupFailed' }); },
    );
    return () => { active = false; };
  }, [phase.name, onMoved]);

  // Prefer Google's scanner (Play services): native UI, no camera permission. Our own camera
  // view is only the fallback for phones without it.
  const nativeScan = useRef<{ remove: () => void } | null>(null);
  useEffect(() => () => nativeScan.current?.remove(), []);

  const startScan = async () => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    const seq = ++scanSeq.current;
    scanned.current = false;
    setPhase(current => current.name === 'intro' && current.notice ? { name: 'intro' } : current);
    try {
      if (CameraView.isModernBarcodeScannerAvailable) {
        nativeScan.current?.remove();
        nativeScan.current = CameraView.onModernBarcodeScanned(({ data }) => {
          nativeScan.current?.remove();
          nativeScan.current = null;
          void CameraView.dismissScanner().catch(() => undefined);
          if (scanSeq.current !== seq) return;
          void onScanned(data);
        });
        try {
          await CameraView.launchScanner({ barcodeTypes: ['qr'] });
          return;
        } catch {
          // Scanner module unavailable after all: fall back to the in-app camera.
          nativeScan.current?.remove();
          nativeScan.current = null;
        }
      }
      if (!permission?.granted) {
        let result: { granted?: boolean; canAskAgain?: boolean } | undefined;
        try {
          result = await requestPermission();
        } catch {
          if (mounted.current && scanSeq.current === seq) {
            setPhase({ name: 'cameraDenied', canAskAgain: permission?.canAskAgain !== false });
          }
          return;
        }
        if (!mounted.current || scanSeq.current !== seq) return;
        if (!result?.granted) {
          const canAskAgain = result?.canAskAgain ?? permission?.canAskAgain ?? true;
          setPhase({ name: 'cameraDenied', canAskAgain });
          return;
        }
      }
      if (mounted.current && scanSeq.current === seq) setPhase({ name: 'scan' });
    } finally {
      scanningRef.current = false;
    }
  };

  const onScanned = async (data: string) => {
    if (scanned.current) return;
    const seq = scanSeq.current;
    const target = Messenger.parseTransferQr(data);
    if (!target) {
      scanned.current = true;
      setPhase({ name: 'invalidCode' });
      return;
    }
    scanned.current = true;
    try {
      const { safetyCode } = await Messenger.describeTransferKey(target);
      if (!mounted.current || scanSeq.current !== seq) return;
      setPhase({ name: 'confirm', target, safetyCode });
    } catch (e) {
      if (!mounted.current || scanSeq.current !== seq) return;
      setPhase({ name: 'error', message: errorText(e) });
    }
  };

  const approve = async (target: TransferTarget, review?: Messenger.UnreadableEnvelopes) => {
    if (approving.current) return;
    approving.current = true;
    setPhase({ name: 'working', step: 'locking' });
    try {
      const approval = await Messenger.approveTransfer(target, (step) => setPhase({ name: 'working', step }),
        review?.ids, review?.previousPhoneIds);
      setNow(Date.now());
      setWaitingError('');
      setPhase({ name: 'waiting', approval });
    } catch (e) {
      setPhase(e instanceof Messenger.UnreadableEnvelopes
        ? { name: 'review', target, review: e }
        : { name: 'error', message: errorText(e) });
    } finally {
      approving.current = false;
    }
  };

  const cancelWaiting = async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setCancelling(true);
    setCancelNotice('');
    let failed = false;
    try {
      await Messenger.cancelTransfer();
      setPhase(current => current.name === 'waiting'
        ? { name: 'intro', notice: 'Move cancelled. Your account still works on this phone.' }
        : current);
    } catch {
      failed = true;
      setCancelNotice('Could not cancel. Checking whether your account has already moved.');
    } finally {
      cancellingRef.current = false;
      setCancelling(false);
    }
    if (failed) await checkWaitingRef.current?.(false, true);
  };

  const remainingMs = phase.name === 'waiting' ? Math.max(0, phase.approval.expiresAt - now) : 0;
  const secondsLeft = Math.ceil(remainingMs / 1000);
  const isExpired = phase.name === 'waiting' && remainingMs === 0;
  const expiredUnreachable = isExpired && pollFailed;

  return (
    <TransferScreen title="Move to a new phone" onBack={onBack} disabled={busy}>
      {phase.name === 'intro' && (
        <>
          {phase.notice && (
            <View style={[styles.card, styles.notice]}>
              <View {...DECORATIVE_HIDE}>
                <Icon name="info" size={20} color={colors.primary} />
              </View>
              <Text accessibilityLiveRegion="polite" style={styles.noticeText}>{phase.notice}</Text>
            </View>
          )}
          <Hero icon="move-account" title={`Move @${account.username}`}>
            You keep your username. Your new phone gets new keys, so your contacts will see a new safety number.
          </Hero>
          <View style={styles.card}>
            <Step number={1} title="On your new phone">
              Open D5 and tap <Text style={styles.emphasis}>Move from my old phone</Text>.
            </Step>
            <Step number={2} title="On this phone">
              Scan the QR code and compare the safety code on both phones.
            </Step>
          </View>
          <MoveNotice isOldPhone />
          <ActionButton icon="scan-code" label="Scan code on new phone" onPress={() => void startScan()} />
        </>
      )}

      {phase.name === 'scan' && (
        <>
          <Text style={styles.body}>Point the camera at the QR code on your new phone.</Text>
          <View style={[styles.cameraFrame, { height: Math.min(320, height / 2) }]}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => void onScanned(data)}
            />
            <View pointerEvents="none" style={styles.cameraMarker} />
          </View>
          <ActionButton variant="secondary" label="Cancel" onPress={returnToIntro} />
        </>
      )}

      {phase.name === 'cameraDenied' && (
        <>
          <Hero icon="camera" title="Camera permission is required">
            {phase.canAskAgain
              ? 'D5 needs camera access to scan the QR code on your new phone.'
              : 'D5 needs camera access to scan the QR code on your new phone. Allow camera access in device settings, then try again.'}
          </Hero>
          <View style={styles.actions}>
            {!phase.canAskAgain && (
              <ActionButton
                icon="settings"
                label="Open settings"
                onPress={() => { void Linking?.openSettings?.()?.catch(() => undefined); }}
              />
            )}
            <ActionButton icon="scan-code" label="Try again" onPress={() => void startScan()} />
            <ActionButton variant="secondary" label="Cancel" onPress={returnToIntro} />
          </View>
        </>
      )}

      {phase.name === 'invalidCode' && (
        <>
          <Hero icon="warning" title="Not a phone-move code">
            No move was attempted. On your new phone, tap "Move from my old phone" and scan the code it shows.
          </Hero>
          <View style={styles.actions}>
            <ActionButton icon="scan-code" label="Scan again" onPress={() => void startScan()} />
            <ActionButton variant="secondary" label="Cancel" onPress={returnToIntro} />
          </View>
        </>
      )}

      {phase.name === 'confirm' && (
        <>
          <Hero icon="verify" title="Compare the safety code">
            Check every group against your new phone. If any group differs, cancel.
          </Hero>
          <SafetyCode code={phase.safetyCode} />
          <MoveNotice isOldPhone />
          <View style={styles.actions}>
            <ActionButton icon="move-account" label="Codes match, move account" onPress={() => void approve(phase.target)} />
            <ActionButton variant="secondary" label="Cancel" onPress={returnToIntro} />
          </View>
        </>
      )}

      {phase.name === 'working' && <Progress text={STEP_TEXT[phase.step]} />}

      {phase.name === 'review' && (
        <>
          <Hero icon="warning" title="Review unreadable messages">
            This phone couldn't read the messages listed below. Retry or cancel to keep them in your inbox.
            Discarding permanently removes these messages, even if the move doesn't finish.
          </Hero>
          <View style={styles.card}>
            <Text style={styles.emphasis}>Envelope IDs: {phase.review.ids.join(', ')}</Text>
            {phase.review.previousPhoneIds.length > 0 && (
              <Text style={styles.warningText}>
                These messages came from a different phone than the one you verified: {phase.review.previousPhoneIds.join(', ')}.
                Ask the sender to resend anything you need before discarding.
              </Text>
            )}
          </View>
          <View style={styles.actions}>
            <ActionButton icon="refresh" label="Retry without discarding" onPress={() => void approve(phase.target)} />
            <ActionButton variant="secondary" label="Cancel move" onPress={returnToIntro} />
            <ActionButton variant="danger" label={`Discard ${phase.review.ids.length === 1 ? 'this message' : `these ${phase.review.ids.length} messages`} and continue`}
              onPress={() => void approve(phase.target, phase.review)} />
          </View>
        </>
      )}

      {phase.name === 'waiting' && (
        <>
          {!expiredUnreachable && <Progress text="Waiting for confirmation from your new phone…" />}
          {!!waitingError && !expiredUnreachable && !cancelNotice && (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.waitingAlert}>
              {waitingError}
            </Text>
          )}
          <Text style={styles.body}>
            Keep D5 open on both phones. This phone signs out automatically when the move finishes.
          </Text>
          {expiredUnreachable ? (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.waitingAlert}>
              Approval time ended. Check your connection to confirm whether your account moved.
            </Text>
          ) : isExpired ? (
            <Text style={styles.hint}>
              Checking whether the move finished…
            </Text>
          ) : (
            <Text style={styles.hint}>
              Approval expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}.
            </Text>
          )}
          {!!cancelNotice && !expiredUnreachable && (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.waitingAlert}>
              {cancelNotice}
            </Text>
          )}
          <View style={styles.actions}>
            {expiredUnreachable && (
              <ActionButton
                icon="refresh"
                label="Check now"
                busy={checkingNow}
                disabled={cancelling}
                onPress={() => void checkWaitingRef.current?.(true)}
              />
            )}
            <ActionButton variant="secondary" label="Cancel move" busy={cancelling} onPress={() => void cancelWaiting()} />
          </View>
        </>
      )}

      {phase.name === 'cleaning' && <Progress text="Removing this account from this phone…" />}
      {phase.name === 'cleanupFailed' && (
        <>
          <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.warningText}>
            Your account has moved. This phone could not finish removing its local chats and keys.
          </Text>
          <ActionButton icon="refresh" label="Retry cleanup" onPress={() => setPhase({ name: 'cleaning' })} />
        </>
      )}

      {phase.name === 'expired' && (
        <>
          <Hero icon="clock" title="The move expired" alert>
            The new phone didn't finish in time. Your account still works on this phone.
          </Hero>
          <ActionButton icon="refresh" label="Try again" onPress={returnToIntro} />
        </>
      )}

      {phase.name === 'error' && (
        <>
          <Hero icon="dismiss" title="The move didn't work">{phase.message}</Hero>
          <Text style={styles.body}>Your account still works on this phone.</Text>
          <ActionButton icon="refresh" label="Try again" onPress={returnToIntro} />
        </>
      )}
    </TransferScreen>
  );
}

// --- small building blocks, shared with TransferReceiveView ---

export function TransferScreen({ title, onBack, disabled, children }: {
  title: string;
  onBack: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <ScreenHeader title={title} onBack={onBack} disabled={disabled} />
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.content}>{children}</View>
      </ScrollView>
    </View>
  );
}

const DECORATIVE_HIDE = {
  accessible: false,
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
};

function formatSpokenSafetyCode(code: string): string {
  const trimmed = code.trim();
  const groups = /\s/.test(trimmed)
    ? trimmed.split(/\s+/).filter(Boolean)
    : trimmed.replace(/(\d{4})/g, '$1, ').trim().replace(/,\s*$/, '').split(/,\s*/);
  return groups.join(', ');
}

export function Hero({ icon, title, alert = false, children }: {
  icon: IconName;
  title: string;
  alert?: boolean;
  children: ReactNode;
}) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const isWarning = icon === 'warning' || icon === 'dismiss';
  const isAlert = isWarning || alert;
  return (
    <View style={styles.hero}>
      <View style={styles.heroIcon} {...DECORATIVE_HIDE}>
        <Icon name={icon} size={26} color={isWarning ? colors.errorText : colors.primary} />
      </View>
      <Text accessibilityRole="header" style={styles.heroTitle}>{title}</Text>
      <Text accessibilityRole={isAlert ? 'alert' : undefined} accessibilityLiveRegion={isAlert ? 'polite' : 'none'} style={styles.body}>
        {children}
      </Text>
    </View>
  );
}

export function SafetyCode({ code }: { code: string }) {
  const styles = useStyles();
  const { fontScale = 1 } = useWindowDimensions();
  // Keep the four groups in two equal columns, or one whole group per line at large text sizes.
  const groupWidth = { flexBasis: 96 * Math.max(1, fontScale) };
  return (
    <View accessible accessibilityLabel={`Safety code ${formatSpokenSafetyCode(code)}`} style={styles.safetyCode}>
      {code.split(' ').map((group, i) => <Text key={i} style={[styles.safetyGroup, groupWidth]}>{group}</Text>)}
    </View>
  );
}

export function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.stepRow}>
      <View style={styles.stepNumber} {...DECORATIVE_HIDE}>
        <Text style={styles.stepNumberText}>{number}</Text>
      </View>
      <View style={styles.stepContent}>
        <Text accessibilityRole="header" accessibilityLabel={`Step ${number}: ${title}`} style={styles.stepTitle}>{title}</Text>
        <Text style={styles.stepText}>{children}</Text>
      </View>
    </View>
  );
}

export function MoveNotice({ isOldPhone = false }: { isOldPhone?: boolean }) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View style={styles.notice}>
      <View {...DECORATIVE_HIDE}>
        <Icon name={isOldPhone ? 'warning' : 'info'} size={20} color={isOldPhone ? colors.errorText : colors.primary} />
      </View>
      <Text style={styles.noticeText}>
        <Text style={styles.emphasis}>Chats move encrypted.</Text>{' '}
        Includes contacts, texts and locally saved delivered photos, up to 8 MiB. Pending photos and verification checkmarks do not move.{' '}
        {isOldPhone
          ? 'After confirmation, D5 signs you out and deletes chats, contacts and keys from this phone.'
          : 'Keep this code private. D5 removes the account from your old phone after confirmation.'}
      </Text>
    </View>
  );
}

function ProgressFace({ text, reducedMotion }: { text: string; reducedMotion: boolean }) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={text} accessibilityLiveRegion="polite" style={styles.progress}>
      <View {...DECORATIVE_HIDE}>
        {reducedMotion
          ? <Icon name="clock" size={18} color={colors.primary} />
          : <ActivityIndicator accessible={false} size="small" color={colors.primary} />}
      </View>
      <Text style={styles.progressText}>{text}</Text>
    </View>
  );
}

function ReducedMotionProgress({ text }: { text: string }) {
  const reducedMotion = useReducedMotion();
  return <ProgressFace text={text} reducedMotion={reducedMotion} />;
}

export function Progress({ text }: { text: string }) {
  if (!AccessibilityInfo) return <ProgressFace text={text} reducedMotion={false} />;
  return <ReducedMotionProgress text={text} />;
}

export const useStyles = themedStyles(colors => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingTop: 8 },
  content: { width: '100%', maxWidth: 448, gap: 16 },
  section: { gap: 12 },
  actions: { gap: 8 },
  hero: { width: '100%', alignItems: 'center', gap: 8 },
  heroIcon: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surfaceContainerHigh,
    alignItems: 'center', justifyContent: 'center',
  },
  heroTitle: { ...LucidTypeScale.headlineSm, color: colors.onSurface, textAlign: 'center', maxWidth: '100%', flexShrink: 1 },
  body: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant, textAlign: 'center', maxWidth: '100%', flexShrink: 1 },
  hint: { ...LucidTypeScale.bodyMdMedium, fontVariant: ['tabular-nums'], color: colors.primary, textAlign: 'center' },
  emphasis: { ...LucidTypeScale.bodyMdMedium, fontFamily: LucidFonts.interSemiBold, color: colors.onSurface },
  card: { backgroundColor: colors.surfaceContainerLow, borderRadius: 16, padding: 16, gap: 16 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNumber: {
    minWidth: 24, minHeight: 24, paddingHorizontal: 4, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceContainerHigh,
  },
  stepNumberText: { ...LucidTypeScale.bodyMdMedium, color: colors.primary },
  stepContent: { flex: 1, gap: 4 },
  stepTitle: { ...LucidTypeScale.titleMd, color: colors.onSurface },
  stepText: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant },
  notice: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  noticeText: { flex: 1, ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant },
  warningText: { ...LucidTypeScale.bodyMd, color: colors.errorText },
  waitingAlert: { ...LucidTypeScale.bodyMd, color: colors.errorText, textAlign: 'center' },
  cameraFrame: {
    borderRadius: 16, overflow: 'hidden', backgroundColor: '#000000',
    alignItems: 'center', justifyContent: 'center',
  },
  cameraMarker: { height: '75%', aspectRatio: 1, borderRadius: 16, borderWidth: 3, borderColor: colors.primary },
  qrFrame: { alignSelf: 'center', borderRadius: 16, overflow: 'hidden', backgroundColor: colors.qrBackground },
  safetyCode: {
    flexDirection: 'row', flexWrap: 'wrap', rowGap: 8, columnGap: 16,
    padding: 16, borderRadius: 16, backgroundColor: colors.surfaceContainerLow,
  },
  safetyGroup: {
    ...LucidTypeScale.titleLg, letterSpacing: 1, fontVariant: ['tabular-nums'], color: colors.primary,
    minWidth: '40%', flexGrow: 1, flexShrink: 1, textAlign: 'center',
  },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  progressText: { ...LucidTypeScale.bodyMdMedium, flexShrink: 1, color: colors.onSurfaceVariant },
}));
