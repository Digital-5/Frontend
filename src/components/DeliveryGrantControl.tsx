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

type State = boolean | 'loading' | 'saving' | 'unknown' | 'unsupported';

export function DeliveryGrantControl({ peer, onReadGrant, onSetGrant, onReadProtection, onRequestDelivery }: DeliveryGrantProps) {
  const styles = useStyles();
  const [state, setState] = useState<State>('loading');
  const [protectedInbox, setProtectedInbox] = useState(false);
  const [requestStatus, setRequestStatus] = useState<'idle' | 'sending' | 'submitted' | 'unknown' | 'limited'>('idle');
  const active = useRef<symbol | null>(null);
  const run = useCallback(async (allowed?: boolean) => {
    if (active.current !== null) return;
    const request = Symbol();
    active.current = request;
    setState(allowed === undefined ? 'loading' : 'saving');
    try {
      let confirmed: boolean;
      if (allowed === undefined) {
        const protection = await onReadProtection();
        confirmed = await onReadGrant(peer);
        if (active.current === request) setProtectedInbox(protection);
      }
      else { await onSetGrant(peer, allowed); confirmed = allowed; }
      if (active.current === request) setState(confirmed);
    } catch (e) {
      // Even a failed write might have reached the server. Check before offering another edit.
      if (active.current === request) setState(unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
    } finally {
      if (active.current === request) active.current = null;
    }
  }, [peer, onReadGrant, onSetGrant, onReadProtection]);

  useEffect(() => {
    void run(); // Viewing a profile is always read-only.
    return () => { active.current = null; };
  }, [run]);

  const sendRequest = async () => {
    if (active.current !== null || typeof state !== 'boolean') return;
    const request = Symbol(); active.current = request;
    setRequestStatus('sending');
    try {
      await onRequestDelivery(peer);
      if (active.current === request) setRequestStatus('submitted');
    } catch (e) {
      if (active.current !== request) return;
      if (unsupportedDeliveryControls(e)) setState('unsupported');
      setRequestStatus(e instanceof ApiError && e.status === 429 ? 'limited' : 'unknown');
    } finally {
      if (active.current === request) active.current = null;
    }
  };

  const isBusy = state === 'loading' || state === 'saving';
  const status = state === 'loading' ? 'Checking permission…' : state === 'saving' ? 'Updating permission…'
    : state === 'unsupported' ? 'This relay does not support delivery controls, or the contact is unavailable.'
    : state === 'unknown' ? 'Could not confirm the current permission.'
    : state ? 'Delivery allowed' : protectedInbox ? 'Delivery not allowed' : 'No explicit delivery grant';
  return (
    <View style={styles.section}>
      <Text style={styles.detail}>Manage this contact’s permission to send you future texts and photos.</Text>
      <Text accessibilityLiveRegion="polite" style={styles.status}>{status}</Text>
      {typeof state === 'boolean' && !protectedInbox && (
        <Text style={styles.detail}>Inbox protection is off. Revoking a grant alone does not prevent delivery. You can enable protection in Settings.</Text>
      )}
      {!isBusy && requestStatus !== 'sending' && (
        <TouchableOpacity accessibilityRole="button" style={styles.action}
          onPress={() => void run(typeof state === 'boolean' ? !state : undefined)}>
          <Text style={styles.label}>{typeof state !== 'boolean' ? 'Check permission again' : state ? 'Revoke delivery' : 'Allow delivery'}</Text>
        </TouchableOpacity>
      )}
      {typeof state === 'boolean' && (
        <>
          <Text style={styles.detail}>To send to this contact, you can request permission without sending a message or photo.</Text>
          {requestStatus === 'submitted' ? (
            <Text accessibilityLiveRegion="polite" style={styles.status}>Request submitted. This does not mean you can send yet.</Text>
          ) : (
            <>
              {requestStatus === 'limited' && <Text style={styles.detail}>Request limit reached. Try again later.</Text>}
              {requestStatus === 'unknown' && <Text style={styles.detail}>Could not confirm the request.</Text>}
              <TouchableOpacity accessibilityRole="button" style={styles.action} disabled={requestStatus === 'sending'}
                onPress={() => void sendRequest()}>
                <Text style={styles.label}>{requestStatus === 'sending' ? 'Requesting…' : 'Request permission to send'}</Text>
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
  status: { color: LucidColors.onSurface, fontFamily: LucidFonts.interSemiBold },
  action: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  label: { color: LucidColors.primary, fontFamily: LucidFonts.interSemiBold },
}));
