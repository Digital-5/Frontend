import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { themedStyles } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { ApiError, unsupportedDeliveryControls } from '../service/api';
import ActionButton from './ActionButton';

export type DeliveryGrantProps = {
  peer: string;
  contactName?: string;
  showRequestPermission?: boolean;
  onReadProtection: () => Promise<boolean>;
  onRequestDelivery: (_recipientId: string) => Promise<void>;
  onReadGrant: (_senderId: string) => Promise<boolean>;
  onSetGrant: (_senderId: string, _allowed: boolean) => Promise<void>;
};

type GrantState = boolean | 'initial' | 'unknown' | 'unsupported';
type PendingAction = 'loading' | 'saving' | null;

export function DeliveryGrantControl({
  peer,
  contactName,
  showRequestPermission = false,
  onReadGrant,
  onSetGrant,
  onReadProtection,
  onRequestDelivery,
}: DeliveryGrantProps) {
  const styles = useStyles();
  const [grant, setGrant] = useState<GrantState>('initial');
  const [pendingAction, setPendingAction] = useState<PendingAction>('loading');
  const [protectedInbox, setProtectedInbox] = useState(false);
  const [requestStatus, setRequestStatus] = useState<'idle' | 'sending' | 'submitted' | 'unknown' | 'limited'>('idle');
  const active = useRef<symbol | null>(null);
  const grantRef = useRef<GrantState>(grant);
  grantRef.current = grant;
  const onReadGrantRef = useRef(onReadGrant);
  const onSetGrantRef = useRef(onSetGrant);
  const onReadProtectionRef = useRef(onReadProtection);
  const onRequestDeliveryRef = useRef(onRequestDelivery);
  onReadGrantRef.current = onReadGrant;
  onSetGrantRef.current = onSetGrant;
  onReadProtectionRef.current = onReadProtection;
  onRequestDeliveryRef.current = onRequestDelivery;

  const run = useCallback(async (allowed?: boolean) => {
    if (active.current !== null) return;
    const request = Symbol();
    active.current = request;
    setPendingAction(allowed === undefined ? 'loading' : 'saving');
    if (allowed === undefined) setRequestStatus('idle');
    try {
      let confirmed: boolean;
      if (allowed === undefined) {
        const [protection, currentGrant] = await Promise.all([
          onReadProtectionRef.current(),
          onReadGrantRef.current(peer),
        ]);
        confirmed = currentGrant;
        if (active.current === request) setProtectedInbox(protection);
      } else {
        await onSetGrantRef.current(peer, allowed);
        confirmed = allowed;
      }
      if (active.current === request) setGrant(confirmed);
    } catch (e) {
      // Even a failed write might have reached the server. Check before offering another edit.
      if (active.current === request) setGrant(unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
    } finally {
      if (active.current === request) {
        active.current = null;
        setPendingAction(null);
      }
    }
  }, [peer]);

  useEffect(() => {
    setGrant('initial');
    setRequestStatus('idle');
    void run(); // Viewing a profile is always read-only.
    return () => { active.current = null; };
  }, [run]);

  const sendRequest = async () => {
    if (active.current !== null || typeof grantRef.current !== 'boolean') return;
    const request = Symbol();
    active.current = request;
    setRequestStatus('sending');
    try {
      await onRequestDeliveryRef.current(peer);
      if (active.current === request) setRequestStatus('submitted');
    } catch (e) {
      if (active.current !== request) return;
      if (unsupportedDeliveryControls(e)) setGrant('unsupported');
      setRequestStatus(e instanceof ApiError && e.status === 429 ? 'limited' : 'unknown');
    } finally {
      if (active.current === request) active.current = null;
    }
  };

  const targetName = contactName?.trim();
  const contactRef = targetName || 'this contact';
  const isBusy = pendingAction !== null;
  const isSendingRequest = requestStatus === 'sending';
  const isStatusError = !isBusy && (grant === 'unknown' || grant === 'unsupported');
  const status = pendingAction === 'loading' ? 'Checking messaging access…'
    : pendingAction === 'saving' ? 'Updating messaging access…'
    : grant === 'unsupported' ? 'This relay does not support messaging controls, or this contact is unavailable.'
    : grant === 'unknown' ? 'Could not confirm messaging access.'
    : grant === 'initial' ? 'Checking messaging access…'
    : grant ? 'Can message you' : protectedInbox ? 'Cannot message you' : 'Not individually allowed';

  const grantActionLabel = typeof grant !== 'boolean'
    ? 'Check again'
    : grant ? 'Stop allowing messages' : targetName ? `Allow messages from ${targetName}` : 'Allow messages';
  const grantActionVariant = grant === false ? 'primary' : 'secondary';

  return (
    <View style={styles.section}>
      <Text style={styles.detail}>Control whether {contactRef} can send you new messages.</Text>
      <Text
        accessibilityRole={isStatusError ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={[styles.status, isStatusError && styles.error]}
      >
        {status}
      </Text>
      {typeof grant === 'boolean' && !protectedInbox && (
        <Text style={styles.detail}>
          Inbox protection is off. Stopping messages here won’t block incoming messages until you enable inbox protection in Settings.
        </Text>
      )}
      {grant !== 'initial' && (
        <ActionButton
          label={grantActionLabel}
          variant={grantActionVariant}
          busy={isBusy}
          disabled={isSendingRequest}
          deferBusyFeedback
          onPress={() => void run(typeof grant === 'boolean' ? !grant : undefined)}
        />
      )}
      {typeof grant === 'boolean' && showRequestPermission && (
        <View style={styles.requestSection}>
          <View style={styles.divider} />
          <Text style={styles.detail}>
            Ask {contactRef} to let you message them. No message content is sent with this request.
          </Text>
          {requestStatus === 'submitted' ? (
            <Text accessibilityLiveRegion="polite" style={styles.status}>
              {targetName
                ? `Request sent. Waiting for ${targetName} to accept before you can send messages.`
                : 'Request sent. Waiting for this contact to accept before you can send messages.'}
            </Text>
          ) : (
            <>
              {requestStatus === 'limited' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.detail, styles.error]}>
                  Request limit reached. Try again later.
                </Text>
              )}
              {requestStatus === 'unknown' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.detail, styles.error]}>
                  Could not confirm the request. Try again.
                </Text>
              )}
              <ActionButton
                label="Request to message"
                variant="primary"
                busy={isSendingRequest}
                disabled={isBusy}
                deferBusyFeedback
                onPress={() => void sendRequest()}
              />
            </>
          )}
        </View>
      )}
    </View>
  );
}

const useStyles = themedStyles(LucidColors => StyleSheet.create({
  section: { alignSelf: 'stretch', gap: 10 },
  requestSection: { alignSelf: 'stretch', gap: 10, marginTop: 4 },
  divider: { height: StyleSheet.hairlineWidth ?? 1, backgroundColor: LucidColors.outlineVariant },
  detail: { textAlign: 'center', color: LucidColors.onSurfaceVariant, fontFamily: LucidFonts.interRegular },
  status: { textAlign: 'center', color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold },
  error: { color: LucidColors.errorText },
}));
