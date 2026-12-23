import { useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import ActionButton, { ActionRow } from '../components/ActionButton';
import { palettes } from '../theme/lucidColors';
import { useTheme } from '../theme/useTheme';
import { errorText } from '../service/errorDetails';
import * as Messenger from '../service/Messenger';
import type { Account, TransferOffer } from '../service/Messenger';
import { Hero, MoveNotice, Progress, SafetyCode, Step, TransferScreen, useStyles } from './TransferSendView';

type Props = {
  onBack: () => void;
  /** The old phone approved and this phone now owns the account. */
  onDone: (account: Account) => void;
};

const POLL_MS = 3000;
const PROLONGED_WAIT_MS = 60_000;

/** New phone: shows a QR code for the old phone to scan, then takes over the account. */
export default function TransferReceiveView({ onBack, onDone }: Props) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const { width, height } = useWindowDimensions();
  const { left = 0, right = 0 } = useSafeAreaInsets();
  const tileSize = Math.min(264, width - left - right - 40, Math.max(176, Math.round(height / 3)));
  // Keep four full white modules outside the SVG, clear of the rounded corners even for a 21-module QR.
  const quietZone = Math.ceil(tileSize / 6);
  const [offer, setOffer] = useState<TransferOffer | null>(null);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [prolongedWait, setProlongedWait] = useState(false);
  const [retryingPoll, setRetryingPoll] = useState(false);
  const [cancelState, setCancelState] = useState<'idle' | 'pending' | 'failed'>('idle');
  const cancelling = useRef(false);
  const settled = useRef(false);
  const mounted = useRef(true);
  const checkNowRef = useRef<((manual?: boolean) => Promise<void>) | null>(null);
  const isCancelling = cancelState === 'pending';

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (cancelState !== 'idle') return;
    let active = true;
    setError('');
    Messenger.startReceivingTransfer()
      .then((next) => { if (active) setOffer(next); })
      .catch((e: unknown) => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [attempt, cancelState]);

  // Waits for the old phone's approval; completes as soon as the server accepts our keys.
  useEffect(() => {
    if (!offer) {
      setProlongedWait(false);
      setRetryingPoll(false);
      checkNowRef.current = null;
      return;
    }
    let active = true;
    let inFlight: Promise<void> | null = null;
    let manualWaiters = 0;
    setProlongedWait(false);
    setRetryingPoll(false);
    const waitTimer = setTimeout(() => {
      if (active && !cancelling.current && !settled.current) setProlongedWait(true);
    }, PROLONGED_WAIT_MS);
    const check = async (manual = false) => {
      if (!active || cancelling.current || settled.current) return;
      if (inFlight) {
        if (!manual) return inFlight;
        manualWaiters++;
        setRetryingPoll(true);
        try {
          await inFlight;
        } finally {
          manualWaiters--;
          if (active && manualWaiters === 0) setRetryingPoll(false);
        }
        return;
      }
      if (manual) {
        manualWaiters++;
        setRetryingPoll(true);
      }
      const execute = async () => {
        try {
          const account = await Messenger.completeReceivingTransfer(() => {
            if (active && !settled.current) { setError(''); setRestoring(true); }
          });
          if (!active || settled.current) return;
          if (account) {
            settled.current = true;
            active = false;
            clearInterval(timer);
            clearTimeout(waitTimer);
            onDone(account);
          } else if (!cancelling.current) {
            setError('');
          }
        } catch (e) {
          if (e instanceof Messenger.TransferRestoreError) {
            clearInterval(timer);
            clearTimeout(waitTimer);
          }
          if (active && !cancelling.current && !settled.current) {
            setError(e instanceof Messenger.TransferRestoreError
              ? e.message
              : 'Could not confirm the move. Check your connection. D5 will keep trying.');
          }
        } finally {
          if (active) setRestoring(false);
        }
      };
      const run = execute();
      inFlight = run;
      try {
        await run;
      } finally {
        if (inFlight === run) inFlight = null;
        if (manual) {
          manualWaiters--;
          if (active && manualWaiters === 0) setRetryingPoll(false);
        }
      }
    };
    checkNowRef.current = check;
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      active = false;
      checkNowRef.current = null;
      clearInterval(timer);
      clearTimeout(waitTimer);
    };
  }, [offer, onDone]);

  const cancel = () => {
    if (cancelling.current || settled.current || restoring) return;
    cancelling.current = true;
    setCancelState('pending');
    void Messenger.cancelReceivingTransfer().then(
      (account) => {
        if (!mounted.current || settled.current) return;
        settled.current = true;
        if (account) onDone(account);
        else onBack();
      },
      (e: unknown) => {
        cancelling.current = false;
        if (!mounted.current || settled.current) return;
        if (e instanceof Messenger.TransferRestoreError) {
          setError(e.message);
          setCancelState('idle');
          return;
        }
        setOffer(null);
        setError('');
        setCancelState('failed');
      },
    );
  };

  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      cancelRef.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  return (
    <TransferScreen title="Move your account" onBack={cancel} disabled={isCancelling || restoring}>
      {!offer && !error && cancelState === 'idle' && <Progress text="Preparing your QR code…" />}

      {restoring && <Progress text="Restoring your chats. Keep both phones open…" />}
      {offer && !restoring && (
        <>
          <View style={styles.section}>
            <Step number={1} title="Scan with your old phone">
              Tap <Text style={styles.emphasis}>Profile → Move to a new phone</Text>.
            </Step>
            <View
              accessible
              accessibilityRole="image"
              accessibilityLabel="QR code for your old phone"
              style={[styles.qrFrame, { padding: quietZone }]}
            >
              <QRCode
                value={offer.qr}
                size={tileSize - 2 * quietZone}
                ecl="M"
                backgroundColor={colors.qrBackground}
                color={colors.qrForeground}
              />
            </View>
            {!!error && (
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.warningText}>{error}</Text>
            )}
            {!error && !isCancelling && (
              <>
                <Progress text="Waiting for your old phone…" />
                {prolongedWait && (
                  <Text accessibilityLiveRegion="polite" style={styles.body}>
                    Still waiting — make sure your old phone scanned this code and approved the move.
                  </Text>
                )}
              </>
            )}
          </View>
          <View style={styles.section}>
            <Step number={2} title="Compare the safety code">
              Keep the QR code private. Only approve if both safety codes match.
            </Step>
            <SafetyCode code={offer.safetyCode} />
          </View>
          <MoveNotice />
        </>
      )}

      {!offer && !!error && <Hero icon="warning" title="Could not prepare the move">{error}</Hero>}
      {cancelState === 'failed' && (
        <Hero icon="warning" title="Could not cancel the move">
          Tap Cancel again to remove the pending move from this phone.
        </Hero>
      )}
      <ActionRow>
        <ActionButton variant="secondary" label="Cancel" busy={isCancelling} disabled={restoring} onPress={cancel} />
        {!!error && (
          <ActionButton
            icon="refresh"
            label="Try again"
            busy={retryingPoll}
            disabled={isCancelling}
            onPress={() => {
              if (isCancelling || cancelling.current || settled.current) return;
              if (offer) {
                void checkNowRef.current?.(true);
              } else {
                setAttempt((n) => n + 1);
              }
            }}
          />
        )}
      </ActionRow>
    </TransferScreen>
  );
}
