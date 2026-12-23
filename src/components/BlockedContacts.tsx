import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type BlockedContact, unsupportedDeliveryControls } from '../service/api';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { themedStyles, useTheme } from '../theme/useTheme';
import ActionButton, { ActionRow, DelayedProgress } from './ActionButton';
import { PrivacyModal } from './ScreenPrivacy';

export type BlockedContactsActions = {
  onReadBlocked: () => Promise<BlockedContact[]>;
  onUnblock: (_senderId: string) => Promise<void>;
};

type State = 'initial' | 'unknown' | 'unsupported' | BlockedContact[];
type Operation = 'refresh' | 'unblock';

export default function BlockedContacts({
  actions,
  disabled = false,
  refreshSignal = 0,
}: {
  actions: BlockedContactsActions;
  disabled?: boolean;
  refreshSignal?: number;
}) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>('initial');
  const [pending, setPending] = useState<Operation | null>(null);
  const [confirming, setConfirming] = useState<BlockedContact | null>(null);
  const [notice, setNotice] = useState('');
  const active = useRef<symbol | null>(null);
  const queuedRefresh = useRef(false);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  const run = useCallback(async (operation: Operation, target?: BlockedContact, queueIfBusy = false) => {
    if (active.current) {
      if (queueIfBusy) queuedRefresh.current = true;
      return;
    }
    const op = Symbol();
    active.current = op;
    setPending(operation);
    setNotice('');
    try {
      if (operation === 'unblock' && target) {
        await actionsRef.current.onUnblock(target.senderId);
        if (op !== active.current) return;
      }
      const list = await actionsRef.current.onReadBlocked();
      if (op === active.current) {
        setState(list);
        if (operation === 'unblock') {
          setConfirming(null);
          setNotice('Contact unblocked.');
        }
      }
    } catch (e) {
      if (op === active.current) {
        setConfirming(null);
        setState(unsupportedDeliveryControls(e) ? 'unsupported' : 'unknown');
      }
    } finally {
      if (op === active.current) {
        active.current = null;
        setPending(null);
        if (queuedRefresh.current) {
          queuedRefresh.current = false;
          void run('refresh');
        }
      }
    }
  }, []);

  useEffect(() => {
    void run('refresh');
    return () => {
      active.current = null;
      queuedRefresh.current = false;
    };
  }, [run]);

  const lastRefreshSignal = useRef(refreshSignal);
  useEffect(() => {
    if (refreshSignal === lastRefreshSignal.current) return;
    lastRefreshSignal.current = refreshSignal;
    void run('refresh', undefined, true);
  }, [refreshSignal, run]);

  const closeConfirm = () => {
    if (pending === 'unblock') return;
    setConfirming(null);
  };

  const locked = disabled || !!pending;
  const isError = state === 'unknown';
  const statusText = typeof state === 'string'
    ? (state === 'initial' ? 'Checking blocked contacts…'
      : state === 'unsupported'
        ? 'Blocked contacts are not available on this relay.'
        : 'Could not confirm blocked contacts.')
    : (state.length === 0
      ? 'No blocked contacts'
      : `${state.length} blocked ${state.length === 1 ? 'contact' : 'contacts'}`);

  const refreshBusy = pending === 'refresh';
  const showRefreshDisabled = locked && !refreshBusy;
  const modalOpen = confirming !== null;

  return (
    <View style={styles.section}>
      <View
        accessibilityElementsHidden={modalOpen}
        importantForAccessibility={modalOpen ? 'no-hide-descendants' : 'auto'}
        aria-hidden={modalOpen}
        style={styles.section}
      >
        <Text
          accessibilityRole={isError ? 'alert' : undefined}
          accessibilityLiveRegion="polite"
          style={[typeof state === 'string' ? styles.text : styles.heading, isError && styles.error]}
        >
          {statusText}
        </Text>
        {typeof state === 'string' ? (
          state !== 'initial' && (
            <TouchableOpacity
              accessible
              accessibilityRole="button"
              accessibilityLabel="Check blocked contacts again"
              accessibilityState={{ busy: refreshBusy, disabled: locked }}
              aria-busy={refreshBusy}
              disabled={locked}
              activeOpacity={0.85}
              onPress={() => { if (!locked) void run('refresh'); }}
              style={[styles.button, showRefreshDisabled && styles.disabled]}
            >
              <Text style={[styles.buttonLabel, showRefreshDisabled && styles.disabledLabel]}>
                Check blocked contacts again
              </Text>
              {refreshBusy && <DelayedProgress busy color={colors.primary} />}
            </TouchableOpacity>
          )
        ) : (
          <>
            <Text style={styles.text}>
              Blocked contacts can’t send you messages or delivery requests. They aren’t notified.
            </Text>
            {!!notice && (
              <Text accessibilityLiveRegion="polite" style={styles.notice}>
                {notice}
              </Text>
            )}
            {state.map((contact) => (
              <View key={contact.senderId} style={styles.contactRow}>
                <Text style={styles.username}>@{contact.username}</Text>
                <TouchableOpacity
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Unblock @${contact.username}`}
                  accessibilityState={{ disabled: locked, busy: false }}
                  disabled={locked}
                  activeOpacity={0.85}
                  onPress={() => { if (!locked) setConfirming(contact); }}
                  style={[styles.unblockButton, locked && styles.disabled]}
                >
                  <Text style={[styles.unblockLabel, locked && styles.disabledLabel]}>Unblock</Text>
                </TouchableOpacity>
              </View>
            ))}
            <TouchableOpacity
              accessible
              accessibilityRole="button"
              accessibilityLabel="Refresh blocked contacts"
              accessibilityState={{ busy: refreshBusy, disabled: locked }}
              aria-busy={refreshBusy}
              disabled={locked}
              activeOpacity={0.85}
              onPress={() => { if (!locked) void run('refresh'); }}
              style={[styles.button, showRefreshDisabled && styles.disabled]}
            >
              <Text style={[styles.buttonLabel, showRefreshDisabled && styles.disabledLabel]}>
                Refresh blocked contacts
              </Text>
              {refreshBusy && <DelayedProgress busy color={colors.primary} />}
            </TouchableOpacity>
          </>
        )}
      </View>

      <PrivacyModal
        visible={modalOpen}
        transparent
        animationType="fade"
        onRequestClose={closeConfirm}
      >
        <View style={styles.modalHost}>
          <View
            style={[
              styles.modalOverlay,
              {
                paddingTop: Math.max(16, (insets.top ?? 0) + 16),
                paddingBottom: Math.max(16, (insets.bottom ?? 0) + 16),
              },
            ]}
            accessibilityViewIsModal
            onAccessibilityEscape={closeConfirm}
          >
            {Platform.OS === 'web' ? (
              <View
                aria-hidden
                style={styles.modalBackdrop}
                onStartShouldSetResponder={() => true}
                onResponderRelease={closeConfirm}
              />
            ) : (
              <Pressable
                accessible
                accessibilityRole="button"
                focusable={false}
                tabIndex={-1}
                style={styles.modalBackdrop}
                accessibilityLabel="Close unblock confirmation"
                onPress={closeConfirm}
              />
            )}
            {confirming && (
              <ScrollView
                style={styles.modalCard}
                contentContainerStyle={styles.modalContent}
                bounces={false}
              >
                <Text accessibilityRole="header" style={styles.modalTitle}>
                  Unblock @{confirming.username}?
                </Text>
                <Text style={styles.modalBody}>
                  Messages sent while blocked won’t be delivered. @{confirming.username} will be able to send a new delivery request, and still needs your permission to message a protected inbox.
                </Text>
                <ActionRow>
                  <ActionButton
                    variant="secondary"
                    label="Cancel"
                    disabled={pending === 'unblock'}
                    onPress={closeConfirm}
                  />
                  <ActionButton
                    variant="primary"
                    label="Unblock"
                    disabled={disabled}
                    busy={pending === 'unblock'}
                    onPress={() => void run('unblock', confirming)}
                  />
                </ActionRow>
              </ScrollView>
            )}
          </View>
        </View>
      </PrivacyModal>
    </View>
  );
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  section: { gap: 8 },
  heading: { color: colors.onSurface, fontFamily: LucidFonts.interSemiBold },
  text: { ...LucidTypeScale.bodyMd, color: colors.onSurfaceVariant },
  notice: { ...LucidTypeScale.bodyMdMedium, color: colors.primary },
  error: { color: colors.errorText },
  contactRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 4,
  },
  username: {
    flexShrink: 1,
    color: colors.onSurface,
    fontFamily: LucidFonts.interSemiBold,
    fontSize: 15,
    lineHeight: 20,
  },
  unblockButton: {
    minHeight: 48,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: colors.surfaceContainerHigh,
    justifyContent: 'center',
    alignItems: 'center',
  },
  unblockLabel: {
    color: colors.onSurface,
    fontFamily: LucidFonts.interSemiBold,
    fontSize: 14,
    textAlign: 'center',
  },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 30,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.surfaceContainerHigh,
  },
  buttonLabel: {
    color: colors.primary,
    fontFamily: LucidFonts.interSemiBold,
    textAlign: 'center',
  },
  disabled: { opacity: 0.75 },
  disabledLabel: { color: colors.onSurfaceVariant },
  modalHost: {
    flex: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    padding: 16,
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    flexGrow: 0,
    alignSelf: 'center',
    borderRadius: 20,
    backgroundColor: colors.surfaceContainerLow,
  },
  modalContent: {
    padding: 24,
    gap: 16,
  },
  modalTitle: {
    fontSize: 20,
    lineHeight: 26,
    fontFamily: LucidFonts.manropeBold,
    color: colors.onSurface,
  },
  modalBody: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
  },
}));
