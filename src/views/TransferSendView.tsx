import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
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
  | { name: 'intro' }
  | { name: 'scan' }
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
  const insets = useSafeAreaInsets();
  const [phase, setPhase] = useState<Phase>({ name: 'intro' });
  const [permission, requestPermission] = useCameraPermissions();
  const [now, setNow] = useState(Date.now());
  const scanned = useRef(false);
  const approving = useRef(false);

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
    if (phase.name !== 'waiting') return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      setNow(Date.now());
      try {
        const state = await Messenger.transferState(phase.expiresAt);
        if (!active) return;
        if (state === 'moved') setPhase({ name: 'cleaning' });
        else if (state === 'expired') setPhase({ name: 'expired' });
      } catch {
        // Offline for a moment: keep waiting, the next check decides.
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(() => void check(), POLL_MS);
    void check();
    return () => {
      active = false;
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
    if (CameraView.isModernBarcodeScannerAvailable) {
      nativeScan.current?.remove();
      nativeScan.current = CameraView.onModernBarcodeScanned(({ data }) => {
        nativeScan.current?.remove();
        nativeScan.current = null;
        void CameraView.dismissScanner().catch(() => undefined);
        void onScanned(data, true);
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

  const onScanned = async (data: string, final = false) => {
    if (scanned.current) return;
    const identityKey = Messenger.parseTransferQr(data);
    if (!identityKey) {
      // The live camera keeps looking; the native scanner has closed, so say what went wrong.
      if (final) {
        setPhase({ name: 'error', message: 'That is not a D5 move code. On the new phone, tap "Move from my old phone" and scan the code it shows.' });
      }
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
    try {
      await Messenger.cancelTransfer();
      setPhase(current => current.name === 'waiting' ? { name: 'intro' } : current);
    } catch (e) {
      setPhase(current => current.name === 'waiting' ? { name: 'error', message: errorText(e) } : current);
    }
  };

  const secondsLeft = phase.name === 'waiting' ? Math.max(0, Math.round((phase.expiresAt - now) / 1000)) : 0;

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity
          accessibilityLabel="Back"
          accessibilityRole="button"
          disabled={busy}
          onPress={onBack}
          style={[styles.backBtn, busy && styles.disabled]}
        >
          <Ionicons name="arrow-back" size={24} color={colors.onSurface} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={styles.title}>Move to a new phone</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {phase.name === 'intro' && (
          <>
            <Hero icon="phone-portrait-outline" title={`Take @${account.username} with you`}>
              Your username and contacts' trust move to the new phone. It gets new keys, so your
              contacts will see that your safety number changed.
            </Hero>
            <Steps
              items={[
                'On the new phone, install D5 and tap "Move from my old phone".',
                'Scan the code it shows and check that both phones show the same safety code.',
                'Keep both phones open until the move finishes. It takes a few seconds.',
              ]}
            />
            <View style={styles.warning}>
              <Ionicons name="alert-circle-outline" size={20} color={colors.errorText} />
              <Text style={styles.warningText}>
                Chat history does not move. Once the new phone has taken over, this phone is signed out
                and its chats and keys are deleted.
              </Text>
            </View>
            <PrimaryButton icon="qr-code-outline" label="Scan code on new phone" onPress={() => void startScan()} />
          </>
        )}

        {phase.name === 'scan' && (
          <>
            <Text style={styles.body}>Point the camera at the QR code on your new phone.</Text>
            <View style={styles.cameraFrame}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={({ data }) => void onScanned(data)}
              />
              <View pointerEvents="none" style={styles.cameraMarker} />
            </View>
            <SecondaryButton label="Cancel" onPress={() => setPhase({ name: 'intro' })} />
          </>
        )}

        {phase.name === 'confirm' && (
          <>
            <Hero icon="shield-checkmark-outline" title="Compare the safety code">
              Your new phone must show exactly this code. If it doesn't, cancel.
            </Hero>
            <SafetyCode code={phase.safetyCode} />
            <PrimaryButton icon="swap-horizontal" label="Codes match, move account" onPress={() => void approve(phase.identityKey)} />
            <SecondaryButton label="Cancel" onPress={() => setPhase({ name: 'intro' })} />
          </>
        )}

        {phase.name === 'working' && <Progress text={STEP_TEXT[phase.step]} />}

        {phase.name === 'review' && (
          <>
            <Hero icon="alert-circle-outline" title="Review unreadable messages">
              This phone couldn't read the messages listed below. Retry or cancel to keep them in your inbox.
              Discarding permanently removes these messages, even if the move doesn't finish.
            </Hero>
            <Text style={styles.body}>Envelope IDs: {phase.review.ids.join(', ')}</Text>
            {phase.review.previousPhoneIds.length > 0 && (
              <Text style={styles.warningText}>
                These messages came from a different phone than the one you verified: {phase.review.previousPhoneIds.join(', ')}.
                Ask the sender to resend anything you need before discarding.
              </Text>
            )}
            <PrimaryButton icon="refresh" label="Retry without discarding" onPress={() => void approve(phase.identityKey)} />
            <SecondaryButton label="Cancel move" onPress={() => setPhase({ name: 'intro' })} />
            <SecondaryButton label={`Discard ${phase.review.ids.length === 1 ? 'this message' : `these ${phase.review.ids.length} messages`} and continue`}
              onPress={() => void approve(phase.identityKey, phase.review)} />
          </>
        )}

        {phase.name === 'waiting' && (
          <>
            <Progress text="Approved. Finishing on your new phone…" />
            <Text style={styles.body}>
              Keep D5 open on the new phone. This phone signs out automatically when it's done.
            </Text>
            <Text style={styles.hint}>
              If nothing happens, the approval expires in {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} and
              nothing changes.
            </Text>
            <SecondaryButton label="Cancel move" onPress={() => void cancelWaiting()} />
          </>
        )}

        {phase.name === 'cleaning' && <Progress text="Removing this account from this phone…" />}
        {phase.name === 'cleanupFailed' && (
          <>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.warningText}>
              Your account has moved. This phone could not finish removing its local chats and keys.
            </Text>
            <PrimaryButton icon="refresh" label="Retry cleanup" onPress={() => setPhase({ name: 'cleaning' })} />
          </>
        )}

        {phase.name === 'expired' && (
          <>
            <Hero icon="time-outline" title="The move expired">
              The new phone didn't finish in time. Nothing changed: your account still works on this phone.
            </Hero>
            <PrimaryButton icon="refresh" label="Try again" onPress={() => setPhase({ name: 'intro' })} />
          </>
        )}

        {phase.name === 'error' && (
          <>
            <Hero icon="close-circle-outline" title="The move didn't work">
              {phase.message}
            </Hero>
            <Text style={styles.hint}>Your account still works on this phone.</Text>
            <PrimaryButton icon="refresh" label="Try again" onPress={() => setPhase({ name: 'intro' })} />
          </>
        )}
      </ScrollView>
    </View>
  );
}

// --- small building blocks, shared with TransferReceiveView ---

export function Hero({ icon, title, children }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  children: ReactNode;
}) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View style={styles.hero}>
      <LinearGradient colors={[colors.primary, colors.primaryDim]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.heroIcon}>
        <Ionicons name={icon} size={28} color="#fff" />
      </LinearGradient>
      <Text style={styles.heroTitle}>{title}</Text>
      <Text style={styles.body}>{children}</Text>
    </View>
  );
}

export function SafetyCode({ code }: { code: string }) {
  const styles = useStyles();
  return (
    <View accessible accessibilityLabel={`Safety code ${code.split('').join(' ')}`} style={styles.safetyCode}>
      {code.split(' ').map((group, i) => <Text key={i} style={styles.safetyGroup}>{group}</Text>)}
    </View>
  );
}

function Steps({ items }: { items: string[] }) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      {items.map((item, i) => (
        <View key={i} style={styles.stepRow}>
          <View style={styles.stepNumber}><Text style={styles.stepNumberText}>{i + 1}</Text></View>
          <Text style={styles.stepText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

export function Progress({ text }: { text: string }) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <View accessibilityLiveRegion="polite" style={styles.progress}>
      <ActivityIndicator size="large" color={colors.primary} />
      <Text style={styles.progressText}>{text}</Text>
    </View>
  );
}

export function PrimaryButton({ icon, label, onPress }: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" onPress={onPress} activeOpacity={0.85}>
      <LinearGradient
        colors={[colors.actionGradientStart, colors.primaryDim]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.primaryBtn}
      >
        <Ionicons name={icon} size={18} color={colors.onAction} />
        <Text style={styles.primaryText}>{label}</Text>
      </LinearGradient>
    </TouchableOpacity>
  );
}

export function SecondaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" onPress={onPress} style={styles.secondaryBtn}>
      <Text style={styles.secondaryText}>{label}</Text>
    </TouchableOpacity>
  );
}

export const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: LucidColors.surface },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 12, gap: 8 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  title: { fontSize: 24, fontFamily: LucidFonts.manropeSemiBold, color: LucidColors.onSurface },
  content: { paddingHorizontal: 20, gap: 16 },
  hero: { alignItems: 'center', gap: 10, paddingVertical: 12 },
  heroIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  heroTitle: { fontSize: 20, fontFamily: LucidFonts.manropeBold, color: LucidColors.onSurface, textAlign: 'center' },
  body: { fontSize: 14, lineHeight: 20, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, textAlign: 'center' },
  hint: { fontSize: 12, lineHeight: 17, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant, textAlign: 'center' },
  card: { backgroundColor: LucidColors.surfaceContainerLow, borderRadius: 16, padding: 16, gap: 14 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNumber: {
    width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
    backgroundColor: LucidColors.surfaceContainerHigh,
  },
  stepNumberText: { fontSize: 12, fontFamily: LucidFonts.interSemiBold, color: LucidColors.primary },
  stepText: { flex: 1, fontSize: 14, lineHeight: 20, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface },
  warning: {
    flexDirection: 'row', gap: 10, padding: 14, borderRadius: 14,
    backgroundColor: LucidColors.surfaceContainerLow, borderWidth: 1, borderColor: LucidColors.errorText,
  },
  warningText: { flex: 1, fontSize: 13, lineHeight: 18, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurface },
  cameraFrame: { height: 320, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  cameraMarker: { width: 220, height: 220, borderRadius: 20, borderWidth: 3, borderColor: LucidColors.primary },
  safetyCode: {
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12,
    paddingVertical: 18, paddingHorizontal: 12, borderRadius: 16, backgroundColor: LucidColors.surfaceContainerHighest,
  },
  safetyGroup: { fontSize: 22, letterSpacing: 2, color: LucidColors.primary, fontFamily: 'monospace' },
  progress: { alignItems: 'center', gap: 16, paddingVertical: 32 },
  progressText: { fontSize: 16, fontFamily: LucidFonts.interSemiBold, color: LucidColors.onSurface, textAlign: 'center' },
  primaryBtn: { flexDirection: 'row', gap: 8, borderRadius: 14, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: LucidColors.onAction, fontFamily: LucidFonts.interSemiBold, fontSize: 15 },
  secondaryBtn: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', backgroundColor: LucidColors.surfaceContainerHigh },
  secondaryText: { color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold, fontSize: 14 },
}));
