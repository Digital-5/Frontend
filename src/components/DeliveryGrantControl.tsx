import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { themedStyles } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import { ApiError, unsupportedDeliveryControls } from '../service/api';

export type DeliveryGrantProps = {
  peer: string;
  onReadProtection: () => Promise<boolean>;
  onRequestDelivery: (_recipientId: string) => Promise<void>;
  onReadGrant: (_senderId: string) => Promise<boolean>;
  onSetGrant: (_senderId: string, _allowed: boolean) => Promise<void>;
};

type GrantState = boolean | 'initial' | 'unknown' | 'unsupported';
type PendingAction = 'loading' | 'saving' | null;

export function DeliveryGrantControl({ peer, onReadGrant, onSetGrant, onReadProtection, onRequestDelivery }: DeliveryGrantProps) {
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
        const protection = await onReadProtectionRef.current();
        confirmed = await onReadGrantRef.current(peer);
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

  const isBusy = pendingAction !== null;
  const isSendingRequest = requestStatus === 'sending';
  const isStatusError = !isBusy && (grant === 'unknown' || grant === 'unsupported');
  const status = pendingAction === 'loading' ? 'Checking permission…'
    : pendingAction === 'saving' ? 'Updating permission…'
    : grant === 'unsupported' ? 'This relay does not support delivery controls, or the contact is unavailable.'
    : grant === 'unknown' ? 'Could not confirm the current permission.'
    : grant === 'initial' ? 'Checking permission…'
    : grant ? 'Delivery allowed' : protectedInbox ? 'Delivery not allowed' : 'No explicit delivery grant';

  const grantActionDisabled = isBusy || isSendingRequest;
  const grantActionLabel = typeof grant !== 'boolean'
    ? 'Check permission again'
    : grant ? 'Revoke delivery' : 'Allow delivery';
  const requestDisabled = isBusy || isSendingRequest;
  const requestLabel = isSendingRequest ? 'Requesting…' : 'Request permission to send';

  return (
    <View style={styles.section}>
      <Text style={styles.detail}>Manage this contact’s permission to send you future texts and photos.</Text>
      <Text
        accessibilityRole={isStatusError ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
        style={[styles.status, isStatusError && styles.error]}
      >
        {status}
      </Text>
      {typeof grant === 'boolean' && !protectedInbox && (
        <Text style={styles.detail}>Inbox protection is off. Revoking a grant alone does not prevent delivery. You can enable protection in Settings.</Text>
      )}
      {grant !== 'initial' && (
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel={grantActionLabel}
          accessibilityState={{ disabled: grantActionDisabled, busy: isBusy }}
          aria-busy={isBusy}
          disabled={grantActionDisabled}
          style={[styles.action, grantActionDisabled && styles.actionDisabled]}
          onPress={() => void run(typeof grant === 'boolean' ? !grant : undefined)}
        >
          <Text style={styles.label}>{grantActionLabel}</Text>
        </TouchableOpacity>
      )}
      {typeof grant === 'boolean' && (
        <>
          <Text style={styles.detail}>To send to this contact, you can request permission without sending a message or photo.</Text>
          {requestStatus === 'submitted' ? (
            <Text accessibilityLiveRegion="polite" style={styles.status}>Request submitted. This does not mean you can send yet.</Text>
          ) : (
            <>
              {requestStatus === 'limited' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.detail, styles.error]}>
                  Request limit reached. Try again later.
                </Text>
              )}
              {requestStatus === 'unknown' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.detail, styles.error]}>
                  Could not confirm the request.
                </Text>
              )}
              <TouchableOpacity
                accessible
                accessibilityRole="button"
                accessibilityLabel={requestLabel}
                accessibilityState={{ disabled: requestDisabled, busy: isSendingRequest }}
                aria-busy={isSendingRequest}
                disabled={requestDisabled}
                style={[styles.action, requestDisabled && styles.actionDisabled]}
                onPress={() => void sendRequest()}
              >
                <Text style={styles.label}>{requestLabel}</Text>
              </TouchableOpacity>
            </>
          )}
        </>
      )}
    </View>
  );
}

const useStyles = themedStyles(LucidColors => StyleSheet.create({
  section: { alignItems: 'center', gap: 8 },
  detail: { textAlign: 'center', color: LucidColors.onSurfaceVariant, fontFamily: LucidFonts.interRegular },
  status: { textAlign: 'center', color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold },
  error: { color: LucidColors.error },
  action: { minHeight: 48, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' },
  actionDisabled: { opacity: 0.5 },
  label: { textAlign: 'center', color: LucidColors.primary, fontFamily: LucidFonts.interSemiBold },
}));
