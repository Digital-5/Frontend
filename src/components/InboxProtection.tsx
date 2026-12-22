import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { type DeliveryRequest, hasCode, unsupportedDeliveryControls } from '../service/api';
import LucidFonts from '../theme/lucidFonts';
import { themedStyles } from '../theme/useTheme';

export type InboxActions = {
  onReadProtection: () => Promise<boolean>;
  onEnableProtection: () => Promise<void>;
  onReadRequests: () => Promise<DeliveryRequest[]>;
  onAccept: (_senderId: string, _requestId: string) => Promise<void>;
  onDecline: (_id: string) => Promise<void>;
  onBlock: (_id: string) => Promise<void>;
};
type State = 'busy' | 'unknown' | 'unsupported' | 'stale' | { protectedInbox: boolean; requests: DeliveryRequest[] };

export default function InboxProtection({ actions }: { actions: InboxActions }) {
  const styles = useStyles();
  const [state, setState] = useState<State>('busy');
  const active = useRef<symbol | null>(null);
  const check = useCallback(async (decision?: () => Promise<void>) => {
    if (active.current) return;
    const op = Symbol(); active.current = op;
    setState('busy');
    try {
      if (decision) await decision();
      if (op !== active.current) return;
      // Never invite opt-in until this relay can also list requests for this account.
      const [protectedInbox, requests] = await Promise.all([actions.onReadProtection(), actions.onReadRequests()]);
      if (op === active.current) setState({ protectedInbox, requests });
    } catch (e) {
      if (op === active.current) setState(hasCode(e, 'STALE_DELIVERY_REQUEST') ? 'stale' :
        unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
    } finally {
      if (op === active.current) active.current = null;
    }
  }, [actions]);
  useEffect(() => {
    void check();
    return () => { active.current = null; };
  }, [check]);

  const button = (label: string, onPress: () => void, accessibilityLabel = label) => (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={styles.button}>
      <Text style={styles.label}>{label}</Text>
    </TouchableOpacity>
  );
  if (typeof state === 'string') return (
    <View style={styles.section}>
      <Text accessibilityLiveRegion={state === 'busy' ? 'none' : 'polite'} style={styles.text}>{state === 'busy' ? 'Checking inbox controls…' : state === 'unsupported'
        ? 'This relay does not support inbox controls. Protection cannot be confirmed.'
        : state === 'stale' ? 'This request is no longer current. Check your inbox again before accepting.'
          : 'Could not confirm inbox settings and requests.'}</Text>
      {state !== 'busy' && button('Check inbox again', () => void check())}
    </View>
  );
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{state.protectedInbox ? 'Inbox protection is on' : 'Inbox protection is off'}</Text>
      <Text style={styles.text}>With protection on, only contacts you allow can send you new texts and photos. Existing chats do not grant permission. Once enabled, protection cannot be turned off.</Text>
      {!state.protectedInbox && button('Enable inbox protection', () => void check(actions.onEnableProtection))}
      <Text style={styles.heading}>Incoming delivery requests</Text>
      <Text style={styles.text}>Accept allows future delivery. Decline dismisses this request. Block stops new requests and deliveries from this sender.</Text>
      {!state.requests.length && <Text style={styles.text}>No pending requests</Text>}
      {state.requests.map(({ senderId, username, requestId }) => (
        <View key={requestId} style={styles.section}>
          <Text style={styles.heading}>@{username}</Text>
          <View style={styles.row}>
            {button('Accept', () => void check(() => actions.onAccept(senderId, requestId)), `Accept request from ${username}`)}
            {button('Decline', () => void check(() => actions.onDecline(senderId)), `Decline request from ${username}`)}
            {button('Block', () => void check(() => actions.onBlock(senderId)), `Block request from ${username}`)}
          </View>
        </View>
      ))}
      {button('Refresh requests', () => void check())}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  section: { gap: 8 },
  heading: { color: colors.onSurface, fontFamily: LucidFonts.interSemiBold },
  text: { color: colors.onSurfaceVariant, fontFamily: LucidFonts.interRegular },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, borderRadius: 12, backgroundColor: colors.surfaceContainerHigh },
  label: { color: colors.primary, fontFamily: LucidFonts.interSemiBold },
}));
