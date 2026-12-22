import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Share, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ApiError } from '../service/api';
import LucidFonts from '../theme/lucidFonts';
import { themedStyles } from '../theme/useTheme';
import ActionButton, { ActionRow } from './ActionButton';

type Invitation = { inviteCode: string; expiresAt: number };
export type InvitationActions = {
  onLoad: () => Promise<Invitation | null>;
  onCreate: () => Promise<Invitation>;
  onCancel: () => Promise<void>;
};

const operations = {
  load: { pending: 'Loading invitation…', error: 'Could not load the invitation. Try again.' },
  create: { pending: 'Creating invitation…', error: 'Could not create an invitation. Try again.' },
  cancel: { pending: 'Cancelling invitation…', error: 'Could not cancel the invitation. Try again.' },
  copy: { pending: 'Copying code…', error: 'Could not copy the code. Try again.' },
  share: { pending: 'Opening share sheet…', error: 'Could not share the code. Try again.' },
};
type Operation = keyof typeof operations;
type Notice = { text: string; isError?: boolean };
const hasExpired = (invite: Invitation) => invite.expiresAt <= Date.now();

export default function Invitations({ actions: { onLoad, onCreate, onCancel } }: { actions: InvitationActions }) {
  const styles = useStyles();
  // An unknown local invitation must not be overwritten without confirmation.
  const [invite, setInvite] = useState<Invitation | null>();
  const [isConfirming, setIsConfirming] = useState(false);
  const [pending, setPending] = useState<Operation | null>('load');
  const [notice, setNotice] = useState<Notice | null>(null);
  const active = useRef<symbol | null>(null);

  const expire = useCallback(() => {
    setInvite(null);
    setIsConfirming(false);
    setNotice({ text: 'Invitation expired.' });
  }, []);

  const run = useCallback(async (operation: Operation, current?: Invitation) => {
    if (active.current) return;
    if (current && hasExpired(current)) return expire();
    const request = Symbol();
    active.current = request;
    setPending(operation);
    setIsConfirming(false);
    setNotice(null);
    try {
      if (operation === 'load' || operation === 'create') {
        if (operation === 'load') setInvite(undefined);
        const next = await (operation === 'load' ? onLoad() : onCreate());
        if (active.current !== request) return;
        if (next && hasExpired(next)) return expire();
        setNotice(null);
        setInvite(next && { inviteCode: next.inviteCode, expiresAt: next.expiresAt });
      } else if (operation === 'cancel') {
        await onCancel();
        if (active.current !== request) return;
        setInvite(null);
        setNotice({ text: 'Invitation cancelled.' });
      } else if (operation === 'copy' && current) {
        const copied = await Clipboard.setStringAsync(current.inviteCode);
        if (active.current !== request) return;
        if (hasExpired(current)) return expire();
        setNotice(copied ? { text: 'Code copied.' } : { text: operations.copy.error, isError: true });
      } else if (operation === 'share' && current) {
        await Share.share({ message: current.inviteCode });
      }
    } catch (error) {
      if (active.current !== request) return;
      if (current && hasExpired(current)) return expire();
      const limited = error instanceof ApiError && error.status === 429;
      setNotice({ text: limited ? 'Invitation limit reached. Try again later.' : operations[operation].error, isError: true });
    } finally {
      if (active.current === request) {
        active.current = null;
        setPending(null);
      }
    }
  }, [expire, onLoad, onCreate, onCancel]);

  useEffect(() => {
    void run('load');
    return () => { active.current = null; };
  }, [run]);

  useEffect(() => {
    if (!invite) return;
    let timer: ReturnType<typeof setTimeout>;
    const checkExpiry = () => {
      clearTimeout(timer);
      const remaining = invite.expiresAt - Date.now();
      if (remaining > 0) timer = setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
      else expire();
    };
    checkExpiry();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') checkExpiry();
    });
    return () => { clearTimeout(timer); listener.remove(); };
  }, [expire, invite]);

  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>Invite someone</Text>
      {invite === null && (
        <Text style={styles.text}>Create a single-use code for someone you trust. It expires after seven days.</Text>
      )}
      {invite && (
        <>
          <Text style={styles.text}>Share this code with one person you trust.</Text>
          <View style={styles.codeArea}>
            <Text selectable textBreakStrategy="simple" style={styles.code}>{invite.inviteCode}</Text>
          </View>
          <Text style={styles.text}>Expires {new Date(invite.expiresAt).toLocaleString()}</Text>
          {isConfirming && (
            <Text accessibilityLiveRegion="polite" style={styles.warning}>
              The current code will stay valid until someone uses it or it expires. This device can only cancel the most recent invitation.
            </Text>
          )}
        </>
      )}
      <View>
        <Text accessibilityLiveRegion="polite" style={[styles.status, notice?.isError && styles.error, (pending || notice) && styles.statusGap]}>
          {pending ? operations[pending].pending : notice?.text}
        </Text>
        {invite === undefined && !pending && (
          <ActionButton label="Retry" variant="secondary" onPress={() => void run('load')} />
        )}
        {invite === null && (
          <ActionButton label="Create invite code" icon="add" disabled={!!pending} busy={pending === 'create'}
            onPress={() => void run('create')} />
        )}
        {invite && (isConfirming ? (
          <View style={styles.confirmation}>
            <ActionButton label="Keep current code" variant="secondary" onPress={() => setIsConfirming(false)} />
            <ActionButton label="Create new code" icon="add" onPress={() => void run('create', invite)} />
          </View>
        ) : (
          <View style={styles.actions}>
            <ActionRow>
              <ActionButton label="Copy code" icon="copy" disabled={!!pending} busy={pending === 'copy'}
                onPress={() => void run('copy', invite)} />
              <ActionButton label="Share code" icon="share" variant="secondary" disabled={!!pending} busy={pending === 'share'}
                onPress={() => void run('share', invite)} />
            </ActionRow>
            <ActionRow>
              <ActionButton label="Create another" variant="link" disabled={!!pending} busy={pending === 'create'}
                onPress={() => {
                  if (hasExpired(invite)) return expire();
                  setNotice(null);
                  setIsConfirming(true);
                }} />
              <ActionButton label="Cancel invitation" variant="danger" disabled={!!pending} busy={pending === 'cancel'}
                onPress={() => void run('cancel', invite)} />
            </ActionRow>
          </View>
        ))}
      </View>
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  panel: { gap: 12 },
  title: { fontFamily: LucidFonts.manropeSemiBold, fontSize: 18, color: colors.onSurface },
  text: { fontFamily: LucidFonts.interRegular, fontSize: 14, color: colors.onSurfaceVariant },
  warning: { fontFamily: LucidFonts.interMedium, fontSize: 14, color: colors.onSurface },
  codeArea: {
    padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerLowest,
  },
  code: { fontFamily: LucidFonts.interSemiBold, fontSize: 18, letterSpacing: 0.6, color: colors.onSurface, writingDirection: 'ltr' },
  status: { fontFamily: LucidFonts.interMedium, fontSize: 13, color: colors.tertiaryText },
  statusGap: { marginBottom: 8 },
  error: { color: colors.errorText },
  confirmation: { gap: 8 },
  actions: { gap: 8 },
}));
