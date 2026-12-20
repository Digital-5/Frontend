import { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { useTheme } from '../theme/useTheme';
import { errorText } from '../service/errorDetails';
import * as Messenger from '../service/Messenger';
import type { Account, TransferOffer } from '../service/Messenger';
import { Hero, PrimaryButton, Progress, SafetyCode, SecondaryButton, useStyles } from './TransferSendView';

type Props = {
  onBack: () => void;
  /** The old phone approved and this phone now owns the account. */
  onDone: (account: Account) => void;
};

const POLL_MS = 3000;

/** New phone: shows a QR code for the old phone to scan, then takes over the account. */
export default function TransferReceiveView({ onBack, onDone }: Props) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [offer, setOffer] = useState<TransferOffer | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setError('');
    Messenger.startReceivingTransfer()
      .then((next) => { if (active) setOffer(next); })
      .catch((e: unknown) => { if (active) setError(errorText(e)); });
    return () => { active = false; };
  }, [attempt]);

  // Waits for the old phone's approval; completes as soon as the server accepts our keys.
  useEffect(() => {
    if (!offer) return;
    let active = true;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        const account = await Messenger.completeReceivingTransfer();
        if (active && account) {
          active = false;
          onDone(account);
        }
      } catch (e) {
        if (active) setError(errorText(e));
      } finally {
        running = false;
      }
    };
    const timer = setInterval(() => void check(), POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [offer, onDone]);

  const cancel = () => {
    void Messenger.cancelReceivingTransfer().finally(onBack);
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <TouchableOpacity accessibilityLabel="Back" accessibilityRole="button" onPress={cancel} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color={colors.onSurface} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={styles.title}>Move from old phone</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
        {!offer && !error && <Progress text="Creating keys for this phone…" />}

        {offer && (
          <>
            <Text style={styles.body}>
              On your old phone, open <Text style={styles.stepText}>Profile → Move to a new phone</Text> and scan this code.
            </Text>
            <View style={{ alignSelf: 'center', padding: 16, borderRadius: 20, backgroundColor: '#fff' }}>
              <QRCode value={offer.qr} size={240} ecl="M" backgroundColor="#fff" color="#000" />
            </View>
            <Text style={styles.hint}>Both phones must show this safety code:</Text>
            <SafetyCode code={offer.safetyCode} />
            <Progress text="Waiting for your old phone…" />
          </>
        )}

        {!!error && (
          <>
            <Hero icon="close-circle-outline" title="Something went wrong">{error}</Hero>
            <PrimaryButton icon="refresh" label="Try again" onPress={() => { setOffer(null); setAttempt((n) => n + 1); }} />
          </>
        )}

        <SecondaryButton label="Cancel" onPress={cancel} />
      </ScrollView>
    </View>
  );
}
