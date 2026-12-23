import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import ActionButton from '../components/ActionButton';
import Icon from '../components/Icon';
import ScreenHeader from '../components/ScreenHeader';
import type { IconName } from '../theme/icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { errorText } from '../service/errorDetails';
import * as Messenger from '../service/Messenger';
import type { Account, TransferStep } from '../service/Messenger';

type Props = {
  account: Account;
  onBack: () => void;
  /** The new phone took over: this phone has forgotten the account. */
  onMoved: () => void;
};

type Phase =
  | { name: 'intro'; notice?: string }
  | { name: 'scan' }
  | { name: 'invalidCode' }
  | { name: 'confirm'; identityKey: string; safetyCode: string }
  | { name: 'review'; identityKey: string; review: Messenger.UnreadableEnvelopes }
  | { name: 'working'; step: TransferStep }
  | { name: 'waiting'; expiresAt: number }
  | { name: 'cleaning' | 'cleanupFailed' }
  | { name: 'expired' }
  | { name: 'error'; message: string };

const STEP_TEXT: Record<TransferStep, string> = {
  locking: 'Pausing your account…',
  fetching: 'Fetching your last messages…',
  approving: 'Approving the new phone…',
};
const POLL_MS = 3000;

/** Old phone: approves moving this account to the phone that shows the QR code. */
export default function TransferSendView({ account, onBack, onMoved }: Props) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const { height } = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>({ name: 'intro' });
  const [permission, requestPermission] = useCameraPermissions();
  const [now, setNow] = useState(Date.now());
  const [cancelling, setCancelling] = useState(false);
  const [cancelNotice, setCancelNotice] = useState('');
  const [pollFailed, setPollFailed] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const scanned = useRef(false);
  const approving = useRef(false);
  const cancellingRef = useRef(false);
  const inFlightPollRef = useRef<Promise<void> | null>(null);
  const checkWaitingRef = useRef<((manual?: boolean) => Promise<void>) | null>(null);

  const busy = phase.name === 'working' || phase.name === 'waiting' ||
    phase.name === 'cleaning' || phase.name === 'cleanupFailed';

  // Leaving now would stop watching for the new phone; use "Cancel move" instead.
  useEffect(() => {
    if (!busy) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [busy]);

  // After approving: wait until the new phone took over, or the approval expired.
  useEffect(() => {
    if (phase.name !== 'waiting') {
      setPollFailed(false);
      setCheckingNow(false);
      setCancelNotice('');
      inFlightPollRef.current = null;
      checkWaitingRef.current = null;
      return;
    }
    let active = true;
    let manualWaiters = 0;
    inFlightPollRef.current = null;
    setPollFailed(false);
    setCheckingNow(false);
    setCancelNotice('');
    const expiresAt = phase.expiresAt;
    const check = async (manual = false) => {
      if (!active || cancellingRef.current) return;
      if (inFlightPollRef.current) {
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
      const execute = async () => {
        setNow(Date.now());
        try {
          const state = await Messenger.transferState(expiresAt);
          if (!active) return;
          setNow(Date.now());
          setPollFailed(false);
          if (state === 'moved') setPhase({ name: 'cleaning' });
          else if (state === 'expired') setPhase({ name: 'expired' });
        } catch {
          // Offline for a moment: keep waiting, the next check decides.
          if (active) {
            setNow(Date.now());
            setPollFailed(true);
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
    const timer = setInterval(() => void check(), POLL_MS);
    void check();
    return () => {
      active = false;
      inFlightPollRef.current = null;
      checkWaitingRef.current = null;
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
    scanned.current = false;
    setPhase(current => current.name === 'intro' && current.notice ? { name: 'intro' } : current);
    if (CameraView.isModernBarcodeScannerAvailable) {
      nativeScan.current?.remove();
      nativeScan.current = CameraView.onModernBarcodeScanned(({ data }) => {
        nativeScan.current?.remove();
        nativeScan.current = null;
        void CameraView.dismissScanner().catch(() => undefined);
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
    const granted = permission?.granted || (await requestPermission()).granted;
    if (!granted) {
      setPhase({ name: 'error', message: 'D5 needs the camera to scan the code on your new phone. Allow it in Android settings.' });
      return;
    }
    setPhase({ name: 'scan' });
  };

  const onScanned = async (data: string) => {
    if (scanned.current) return;
    const identityKey = Messenger.parseTransferQr(data);
    if (!identityKey) {
      scanned.current = true;
      setPhase({ name: 'invalidCode' });
      return;
    }
    scanned.current = true;
    try {
      const { safetyCode } = await Messenger.describeTransferKey(identityKey);
      setPhase({ name: 'confirm', identityKey, safetyCode });
    } catch (e) {
      setPhase({ name: 'error', message: errorText(e) });
    }
  };

  const approve = async (identityKey: string, review?: Messenger.UnreadableEnvelopes) => {
    if (approving.current) return;
    approving.current = true;
    setPhase({ name: 'working', step: 'locking' });
    try {
      const { expiresAt } = await Messenger.approveTransfer(identityKey, (step) => setPhase({ name: 'working', step }),
        review?.ids, review?.previousPhoneIds);
      setNow(Date.now());
      setPhase({ name: 'waiting', expiresAt });
    } catch (e) {
      setPhase(e instanceof Messenger.UnreadableEnvelopes
        ? { name: 'review', identityKey, review: e }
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
    if (failed) await checkWaitingRef.current?.(false);
  };

  const remainingMs = phase.name === 'waiting' ? Math.max(0, phase.expiresAt - now) : 0;
  const secondsLeft = Math.ceil(remainingMs / 1000);
  const isExpired = phase.name === 'waiting' && remainingMs === 0;
  const expiredUnreachable = isExpired && pollFailed;

  return (
    <TransferScreen title="Move to a new phone" onBack={onBack} disabled={busy}>
      {phase.name === 'intro' && (
        <>
          {phase.notice && (
            <View style={[styles.card, styles.notice]}>
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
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
          <ActionButton variant="secondary" label="Cancel" onPress={() => setPhase({ name: 'intro' })} />
        </>
      )}

      {phase.name === 'invalidCode' && (
        <>
          <Hero icon="warning" title="Not a phone-move code">
            No move was attempted. On your new phone, tap "Move from my old phone" and scan the code it shows.
          </Hero>
          <View style={styles.actions}>
            <ActionButton icon="scan-code" label="Scan again" onPress={() => void startScan()} />
            <ActionButton variant="secondary" label="Cancel" onPress={() => setPhase({ name: 'intro' })} />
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
            <ActionButton icon="move-account" label="Codes match, move account" onPress={() => void approve(phase.identityKey)} />
            <ActionButton variant="secondary" label="Cancel" onPress={() => setPhase({ name: 'intro' })} />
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
            <ActionButton icon="refresh" label="Retry without discarding" onPress={() => void approve(phase.identityKey)} />
            <ActionButton variant="secondary" label="Cancel move" onPress={() => setPhase({ name: 'intro' })} />
            <ActionButton variant="danger" label={`Discard ${phase.review.ids.length === 1 ? 'this message' : `these ${phase.review.ids.length} messages`} and continue`}
              onPress={() => void approve(phase.identityKey, phase.review)} />
          </View>
        </>
      )}

      {phase.name === 'waiting' && (
        <>
          {!expiredUnreachable && <Progress text="Approved. Finishing on your new phone…" />}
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
          {!!cancelNotice && (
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
          <Hero icon="clock" title="The move expired">
            The new phone didn't finish in time. Your account still works on this phone.
          </Hero>
          <ActionButton icon="refresh" label="Try again" onPress={() => setPhase({ name: 'intro' })} />
        </>
      )}

      {phase.name === 'error' && (
        <>
          <Hero icon="dismiss" title="The move didn't work">{phase.message}</Hero>
          <Text style={styles.body}>Your account still works on this phone.</Text>
          <ActionButton icon="refresh" label="Try again" onPress={() => setPhase({ name: 'intro' })} />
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

export function Hero({ icon, title, children }: {
  icon: IconName;
  title: string;
  children: ReactNode;
}) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const isWarning = icon === 'warning' || icon === 'dismiss';
  return (
    <View style={styles.hero}>
      <View style={styles.heroIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name={icon} size={26} color={isWarning ? colors.errorText : colors.primary} />
      </View>
      <Text accessibilityRole="header" style={styles.heroTitle}>{title}</Text>
      <Text accessibilityRole={isWarning ? 'alert' : undefined} accessibilityLiveRegion={isWarning ? 'polite' : 'none'} style={styles.body}>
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
    <View accessible accessibilityLabel={`Safety code ${code.split('').join(' ')}`} style={styles.safetyCode}>
      {code.split(' ').map((group, i) => <Text key={i} style={[styles.safetyGroup, groupWidth]}>{group}</Text>)}
    </View>
  );
}

export function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.stepRow}>
      <View style={styles.stepNumber} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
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
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name={isOldPhone ? 'warning' : 'info'} size={20} color={isOldPhone ? colors.errorText : colors.primary} />
      </View>
      <Text style={styles.noticeText}>
        <Text style={styles.emphasis}>Chat history does not move.</Text>{' '}
        {isOldPhone
          ? 'After the move, D5 signs you out and deletes chats, contacts and keys from this phone.'
          : 'D5 deletes chats, contacts and keys from your old phone.'}
      </Text>
    </View>
  );
}

export function Progress({ text }: { text: string }) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={text} accessibilityLiveRegion="polite" style={styles.progress}>
      <ActivityIndicator accessible={false} size="small" color={colors.primary} />
      <Text style={styles.progressText}>{text}</Text>
    </View>
  );
}

export const useStyles = themedStyles(colors => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20, paddingTop: 8 },
  content: { width: '100%', maxWidth: 448, gap: 16 },
  section: { gap: 12 },
  actions: { gap: 8 },
  hero: { alignItems: 'center', gap: 8 },
  heroIcon: {
    width: 52, height: 52, borderRadius: 26, backgroundColor: colors.surfaceContainerHigh,
    alignItems: 'center', justifyContent: 'center',
  },
  heroTitle: { ...LucidTypeScale.headlineSm, color: colors.onSurface, textAlign: 'center' },
  body: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant, textAlign: 'center' },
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
    borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surfaceContainerLowest,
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
