import { useCallback, useEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { type DeliveryRequest, hasCode, unsupportedDeliveryControls } from '../service/api';
import { palettes } from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { themedStyles, useTheme } from '../theme/useTheme';
import { DelayedProgress } from './ActionButton';

export type InboxActions = {
  onReadProtection: () => Promise<boolean>;
  onEnableProtection: () => Promise<void>;
  onReadRequests: () => Promise<DeliveryRequest[]>;
  onAccept: (_senderId: string, _requestId: string) => Promise<void>;
  onDecline: (_id: string) => Promise<void>;
  onBlock: (_id: string) => Promise<void>;
};
type State = 'initial' | 'unknown' | 'unsupported' | 'stale' | { protectedInbox: boolean; requests: DeliveryRequest[] };
type Operation = 'refresh' | 'enable' | `${'accept' | 'decline' | 'block'}:${string}`;

const ACTION_GAP = 8;
const DECISION_PADDING_X = 60;
const ACTION_TEXT_BASIS = 56;
const ACTION_BASIS = DECISION_PADDING_X + ACTION_TEXT_BASIS;

export default function InboxProtection({ actions, disabled = false }: { actions: InboxActions; disabled?: boolean }) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const { fontScale = 1 } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(0);
  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    setContentWidth(nativeEvent.layout.width);
  }, []);
  const decisionBasis = DECISION_PADDING_X + ACTION_TEXT_BASIS * Math.max(1, fontScale);
  const stackActions = contentWidth > 0 && contentWidth < 3 * decisionBasis + 2 * ACTION_GAP;
  const [state, setState] = useState<State>('initial');
  const [pending, setPending] = useState<Operation | null>(null);
  const active = useRef<symbol | null>(null);
  const check = useCallback(async (operation: Operation, decision?: () => Promise<void>) => {
    if (active.current) return;
    const op = Symbol(); active.current = op;
    setPending(operation);
    try {
      if (operation === 'enable') {
        // The PUT already verifies protectedInbox === true. It doesn't change pending requests.
        await actions.onEnableProtection();
        if (op === active.current) setState(previous =>
          typeof previous === 'string' ? previous : { ...previous, protectedInbox: true });
        return;
      }
      if (decision) await decision();
      if (op !== active.current) return;
      // Never invite opt-in until this relay can also list requests for this account.
      const [protectedInbox, requests] = await Promise.all([actions.onReadProtection(), actions.onReadRequests()]);
      if (op === active.current) setState({ protectedInbox, requests });
    } catch (e) {
      if (op === active.current) setState(hasCode(e, 'STALE_DELIVERY_REQUEST') ? 'stale' :
        unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
    } finally {
      if (op === active.current) {
        active.current = null;
        setPending(null);
      }
    }
  }, [actions]);
  useEffect(() => {
    void check('refresh');
    return () => { active.current = null; };
  }, [check]);

  const button = (label: string, operation: Operation, decision?: () => Promise<void>,
    accessibilityLabel = label, variant?: 'primary' | 'neutral' | 'danger') => {
    const busy = pending === operation;
    const locked = disabled || !!pending;
    const showDisabled = locked && !busy;
    const progressColor = variant === 'primary'
      ? colors.surface
      : variant === 'danger'
        ? colors.errorText
        : variant === 'neutral'
          ? colors.onSurface
          : colors.primary;
    return (
      <TouchableOpacity
        accessible
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ busy, disabled: locked }}
        aria-busy={busy}
        disabled={locked}
        onPress={() => { if (!locked) void check(operation, decision); }}
        activeOpacity={0.85}
        style={[
          styles.button,
          variant && styles.decision,
          variant && stackActions && styles.stackedDecision,
          variant === 'primary' && !showDisabled && styles.primary,
          showDisabled && styles.disabled,
        ]}
      >
        <Text style={[
          styles.label,
          variant && styles.decisionLabel,
          variant === 'primary' && !showDisabled && styles.primaryLabel,
          variant === 'danger' && !showDisabled && styles.dangerLabel,
          showDisabled && styles.disabledLabel,
        ]}>
          {label}
        </Text>
        {busy && <DelayedProgress busy color={progressColor} />}
      </TouchableOpacity>
    );
  };
  const statusText = typeof state === 'string'
    ? (state === 'initial' ? 'Checking inbox controls…'
      : state === 'unsupported'
        ? 'This relay does not support inbox controls. Protection cannot be confirmed.'
        : state === 'stale'
          ? 'This request is no longer current. Check your inbox again before accepting.'
          : 'Could not confirm inbox settings and requests.')
    : (state.protectedInbox ? 'Inbox protection is on' : 'Inbox protection is off');

  return (
    <View style={styles.section} onLayout={onLayout}>
      <Text accessibilityLiveRegion="polite" style={typeof state === 'string' ? styles.text : styles.heading}>
        {statusText}
      </Text>
      {typeof state === 'string' ? (
        state !== 'initial' && button('Check inbox again', 'refresh')
      ) : (
        <>
          <Text style={styles.text}>With protection on, only contacts you allow can send you new texts and photos. Existing chats do not grant permission. Once enabled, protection cannot be turned off.</Text>
          {!state.protectedInbox && button('Enable inbox protection', 'enable')}
          <Text style={styles.heading}>Incoming delivery requests</Text>
          <Text style={styles.text}>Accept allows future delivery. Decline dismisses this request. Block stops new requests and deliveries from this sender.</Text>
          {!state.requests.length && <Text style={styles.text}>No pending requests</Text>}
          {state.requests.map(({ senderId, username, requestId }) => (
            <View key={requestId} style={styles.section}>
              <Text style={styles.heading}>@{username}</Text>
              <View style={styles.row}>
                {button('Accept', `accept:${requestId}`, () => actions.onAccept(senderId, requestId), `Accept request from ${username}`, 'primary')}
                {button('Decline', `decline:${requestId}`, () => actions.onDecline(senderId), `Decline request from ${username}`, 'neutral')}
                {button('Block', `block:${requestId}`, () => actions.onBlock(senderId), `Block request from ${username}`, 'danger')}
              </View>
            </View>
          ))}
          {button('Refresh requests', 'refresh')}
        </>
      )}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  section: { gap: 8 },
  heading: { color: colors.onSurface, fontFamily: LucidFonts.interSemiBold },
  text: { color: colors.onSurfaceVariant, fontFamily: LucidFonts.interRegular },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: ACTION_GAP },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 30, paddingVertical: 8, borderRadius: 12, backgroundColor: colors.surfaceContainerHigh },
  label: { color: colors.primary, fontFamily: LucidFonts.interSemiBold, textAlign: 'center' },
  decision: { flexGrow: 1, flexBasis: ACTION_BASIS, minHeight: 48, paddingHorizontal: 30, paddingVertical: 8 },
  stackedDecision: { flexBasis: '100%' },
  decisionLabel: { color: colors.onSurface, fontSize: 14, alignSelf: 'stretch', textAlign: 'center' },
  primary: { backgroundColor: colors.primary },
  primaryLabel: { color: colors.surface },
  dangerLabel: { color: colors.errorText },
  disabled: { opacity: 0.75 },
  disabledLabel: { color: colors.onSurfaceVariant },
}));
