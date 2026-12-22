import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import SafetyNumber from './SafetyNumber';
import type { IdentityComparison } from '../service/Messenger';
import { themedStyles } from '../theme/useTheme';

export type IdentityReviewProps = {
  isRequired: boolean; isVerified: boolean; hasHeld: boolean;
  onCancelHeld: () => Promise<void>;
  onCompare: () => Promise<IdentityComparison>;
  onMatch: (comparison: IdentityComparison) => Promise<void>;
  onMismatch: (comparison: IdentityComparison) => Promise<void>;
};

export function IdentityReview({ isRequired, isVerified, hasHeld, onCancelHeld, onCompare, onMatch, onMismatch }: IdentityReviewProps) {
  const styles = useStyles();
  const [review, setReview] = useState<IdentityComparison>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const run = async (action: () => Promise<void>) => {
    if (working.current) return;
    working.current = true; setBusy(true); setError('');
    try { await action(); }
    catch { setReview(undefined); setError('Could not complete the check. Review the current code and message status before trying again.'); }
    finally { working.current = false; setBusy(false); }
  };
  const button = (label: string, onPress: () => void) => (
    <TouchableOpacity accessibilityRole="button" disabled={busy} onPress={onPress} style={styles.button}>
      <Text style={styles.action}>{label}</Text>
    </TouchableOpacity>
  );
  const count = review?.heldIds.length ?? 0;
  return (
    <View style={styles.panel}>
      {isRequired && <Text style={styles.text}>Check this contact’s security code before sending.</Text>}
      {hasHeld && <Text style={styles.text}>Your held text hasn’t been sent.</Text>}
      {!isRequired && <Text style={styles.text}>{isVerified ? 'Identity verified' : 'Unverified contact · comparison is optional'}</Text>}
      {error !== '' && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
      {!review && hasHeld && button('Cancel held messages', () => void run(onCancelHeld))}
      {!review ? button('Compare security codes', () => void run(async () => setReview(await onCompare()))) : (
        <ScrollView style={styles.review} keyboardShouldPersistTaps="handled">
          <Text style={styles.text}>Compare in person or on a trusted call. Your code must match the contact code on their screen, and theirs must match the contact code here.</Text>
          <Text style={styles.label}>Your code</Text><SafetyNumber value={review.ownFingerprint} />
          <Text style={styles.label}>Contact code</Text><SafetyNumber value={review.fingerprint} />
          {button(count ? `Codes match — send ${count} held message${count === 1 ? '' : 's'}` : 'Codes match — verify',
            () => void run(async () => { await onMatch(review); setReview(undefined); }))}
          {button('Codes don’t match — cancel', () => void run(async () => { await onMismatch(review); setReview(undefined); }))}
          {button('Not now', () => setReview(undefined))}
        </ScrollView>
      )}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  panel: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: colors.surfaceContainerLow },
  review: { maxHeight: 260 },
  text: { color: colors.onSurface }, label: { color: colors.onSurfaceVariant, marginTop: 8 },
  action: { color: colors.primary }, button: { minHeight: 44, justifyContent: 'center' },
}));
