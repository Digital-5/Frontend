import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import ActionButton from './ActionButton';
import SafetyNumber from './SafetyNumber';
import { PrivacyModal } from './ScreenPrivacy';
import type { IdentityComparison } from '../service/Messenger';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';

const ERROR_COPY =
  'Could not complete the check. Review the current code and message status before trying again.';
const CANCEL_HELD_ERROR_COPY = 'Could not cancel held messages. Try again.';
const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
} as const;

type MutatingAction = 'match' | 'mismatch' | 'cancelHeld';
type MismatchNotice = { cancelledCount: number } | null;

function ReducedMotionLoadingIndicator({ color }: { color: string }) {
  const reducedMotion = useReducedMotion();
  return reducedMotion ? (
    <Ionicons name="time-outline" size={20} color={color} {...DECORATIVE_ICON_PROPS} />
  ) : (
    <ActivityIndicator size="small" color={color} {...DECORATIVE_ICON_PROPS} />
  );
}

function LoadingIndicator({ color }: { color: string }) {
  if (!AccessibilityInfo) {
    return <ActivityIndicator size="small" color={color} {...DECORATIVE_ICON_PROPS} />;
  }
  return <ReducedMotionLoadingIndicator color={color} />;
}

export type IdentityReviewProps = {
  isRequired: boolean;
  isVerified: boolean;
  hasHeld: boolean;
  contactName?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onCancelHeld: () => Promise<void>;
  onCompare: () => Promise<IdentityComparison>;
  onMatch: (comparison: IdentityComparison) => Promise<void>;
  onMismatch: (comparison: IdentityComparison) => Promise<void>;
};

function mismatchMessage(cancelledCount: number): string {
  if (cancelledCount > 0) {
    const cancelled =
      cancelledCount === 1
        ? '1 held message was cancelled.'
        : `${cancelledCount} held messages were cancelled.`;
    return `${cancelled} Reach out another way before sending.`;
  }
  return 'Contact marked unverified. Reach out another way before sending.';
}

export function IdentityReview({
  isRequired,
  hasHeld,
  contactName,
  open,
  onOpenChange,
  onCancelHeld,
  onCompare,
  onMatch,
  onMismatch,
}: IdentityReviewProps) {
  const colors = palettes[useTheme()];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [review, setReview] = useState<IdentityComparison>();
  const [error, setError] = useState('');
  const [cancelHeldError, setCancelHeldError] = useState('');
  const [mutatingAction, setMutatingAction] = useState<MutatingAction | null>(null);
  const [comparing, setComparing] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const [mismatchNotice, setMismatchNotice] = useState<MismatchNotice>(null);

  const mutatingRef = useRef<MutatingAction | null>(null);
  const compareSessionRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const hasFetchedForOpen = useRef(false);
  const pendingOpenFetchRef = useRef(false);
  const reviewRef = useRef(review);
  reviewRef.current = review;
  const onCompareRef = useRef(onCompare);
  onCompareRef.current = onCompare;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isControlled = open !== undefined;
  const modalVisible = isControlled ? open : internalOpen;
  const busy = comparing || mutatingAction !== null;
  const modalDismissLocked = mutatingAction === 'match' || mutatingAction === 'mismatch';

  const runMutating = useCallback(async (actionName: MutatingAction, action: (session: number) => Promise<void>) => {
    if (mutatingRef.current !== null || compareSessionRef.current !== null) return;
    mutatingRef.current = actionName;
    setMutatingAction(actionName);
    setError('');
    if (actionName === 'cancelHeld') {
      setCancelHeldError('');
    }
    const session = sessionRef.current;
    try {
      await action(session);
      if (mountedRef.current && actionName !== 'cancelHeld' && session === sessionRef.current) {
        setCancelHeldError('');
      }
    } catch {
      if (!mountedRef.current) return;
      if (actionName === 'cancelHeld') {
        setCancelHeldError(CANCEL_HELD_ERROR_COPY);
      } else if (session === sessionRef.current) {
        setReview(undefined);
        setError(ERROR_COPY);
      }
    } finally {
      mutatingRef.current = null;
      if (mountedRef.current) setMutatingAction(null);
    }
  }, []);

  const compare = useCallback(async (openAfter: boolean) => {
    if (mutatingRef.current !== null || compareSessionRef.current !== null) return;
    const session = sessionRef.current;
    compareSessionRef.current = session;
    setComparing(true);
    setError('');
    setMismatchNotice(null);
    try {
      const result = await onCompareRef.current();
      if (!mountedRef.current || session !== sessionRef.current) return;
      setReview(result);
      if (openAfter) {
        setInternalOpen(true);
        onOpenChangeRef.current?.(true);
      }
    } catch {
      if (mountedRef.current && session === sessionRef.current) {
        setReview(undefined);
        setError(ERROR_COPY);
      }
    } finally {
      if (compareSessionRef.current === session) {
        compareSessionRef.current = null;
        if (mountedRef.current) setComparing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (open === true) {
      if (reviewRef.current) {
        hasFetchedForOpen.current = true;
        pendingOpenFetchRef.current = false;
        return;
      }
      if (!hasFetchedForOpen.current) {
        if (mutatingRef.current !== null) {
          pendingOpenFetchRef.current = true;
          return;
        }
        if (compareSessionRef.current !== null) {
          hasFetchedForOpen.current = true;
          pendingOpenFetchRef.current = false;
          return;
        }
        hasFetchedForOpen.current = true;
        pendingOpenFetchRef.current = false;
        void compare(false);
      }
    } else if (open === false) {
      hasFetchedForOpen.current = false;
      pendingOpenFetchRef.current = false;
      sessionRef.current += 1;
      if (compareSessionRef.current !== null) {
        compareSessionRef.current = null;
        setComparing(false);
      }
      setReview(undefined);
      setError('');
      setInternalOpen(false);
    }
  }, [open, compare]);

  useEffect(() => {
    if (open !== true || mutatingAction !== null || !pendingOpenFetchRef.current) return;
    pendingOpenFetchRef.current = false;
    if (reviewRef.current || hasFetchedForOpen.current) return;
    if (compareSessionRef.current !== null) {
      hasFetchedForOpen.current = true;
      return;
    }
    hasFetchedForOpen.current = true;
    void compare(false);
  }, [open, mutatingAction, compare]);

  const closeModal = useCallback(() => {
    if (mutatingRef.current === 'match' || mutatingRef.current === 'mismatch') return;
    sessionRef.current += 1;
    if (compareSessionRef.current !== null) {
      compareSessionRef.current = null;
      setComparing(false);
    }
    hasFetchedForOpen.current = false;
    pendingOpenFetchRef.current = false;
    setReview(undefined);
    setError('');
    setInternalOpen(false);
    onOpenChangeRef.current?.(false);
  }, []);

  const showBanner = isRequired || hasHeld;
  const activeError = error || cancelHeldError;
  const showInlineError = !modalVisible && activeError !== '';
  const showInline = showBanner || mismatchNotice !== null || showInlineError;

  if (!showInline && !modalVisible) return null;

  const count = review?.heldIds.length ?? 0;
  const contactSafetyLabel = contactName ? `${contactName}’s safety number` : 'Contact safety number';
  const matchLabel = count > 0
    ? `Codes match — send ${count} held message${count === 1 ? '' : 's'}`
    : 'Codes match — verify';
  const mismatchLabel = count > 0 ? 'Codes don’t match — cancel' : 'Codes don’t match';

  return (
    <>
      {showInline && (
        <View style={styles.wrapper}>
          {mismatchNotice !== null && (
            <View style={styles.mismatchBanner}>
              <View style={styles.bannerHeader}>
                <View {...DECORATIVE_ICON_PROPS} style={styles.iconBadge}>
                  <Ionicons name="alert-circle-outline" size={20} color={colors.errorText} {...DECORATIVE_ICON_PROPS} />
                </View>
                <Text
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                  style={styles.mismatchText}
                >
                  {mismatchMessage(mismatchNotice.cancelledCount)}
                </Text>
              </View>
              <View style={styles.dismissRow}>
                <ActionButton
                  label="Dismiss"
                  variant="inline"
                  onPress={() => setMismatchNotice(null)}
                />
              </View>
            </View>
          )}

          {showBanner && (
            <View style={styles.banner}>
              <View style={styles.bannerHeader}>
                <View {...DECORATIVE_ICON_PROPS} style={styles.iconBadge}>
                  <Ionicons name="shield-outline" size={20} color={colors.errorText} {...DECORATIVE_ICON_PROPS} />
                </View>
                <View style={styles.bannerCopy}>
                  {isRequired && (
                    <Text style={styles.bannerTitle}>
                      Check this contact’s security code before sending.
                    </Text>
                  )}
                  {hasHeld && (
                    <Text style={styles.bannerSubtitle}>
                      Your held text hasn’t been sent.
                    </Text>
                  )}
                </View>
              </View>
              {showInlineError && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>
                  {activeError}
                </Text>
              )}
              <View style={styles.bannerActions}>
                <ActionButton
                  label="Compare security codes"
                  icon="verify"
                  busy={comparing}
                  disabled={busy}
                  deferBusyFeedback
                  onPress={() => void compare(true)}
                />
                {hasHeld && (
                  <ActionButton
                    label="Cancel held messages"
                    variant="secondary"
                    busy={mutatingAction === 'cancelHeld'}
                    disabled={busy}
                    deferBusyFeedback
                    onPress={() => void runMutating('cancelHeld', () => onCancelHeld())}
                  />
                )}
              </View>
            </View>
          )}

          {!showBanner && showInlineError && (
            <View style={styles.banner}>
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>
                {activeError}
              </Text>
              <View style={styles.dismissRow}>
                <ActionButton
                  label="Dismiss"
                  variant="inline"
                  onPress={() => {
                    setError('');
                    setCancelHeldError('');
                  }}
                />
              </View>
            </View>
          )}
        </View>
      )}

      <PrivacyModal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={closeModal}
      >
        <View
          style={styles.modalBackdrop}
          accessibilityViewIsModal
          onAccessibilityEscape={closeModal}
        >
          <ScrollView
            contentContainerStyle={[
              styles.modalScrollContent,
              {
                paddingTop: Math.max(24, (insets.top ?? 0) + 16),
                paddingBottom: Math.max(24, (insets.bottom ?? 0) + 16),
                paddingLeft: Math.max(16, (insets.left ?? 0) + 16),
                paddingRight: Math.max(16, (insets.right ?? 0) + 16),
              },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={true}
          >
            <View style={styles.modalCard} aria-label="Compare security codes">
              <View style={styles.modalHeader}>
                <View {...DECORATIVE_ICON_PROPS} style={styles.modalIconBadge}>
                  <Ionicons name="shield-checkmark-outline" size={26} color={colors.primary} {...DECORATIVE_ICON_PROPS} />
                </View>
                <Text accessibilityRole="header" style={styles.modalTitle}>
                  Compare security codes
                </Text>
                <Text style={styles.modalExplainer}>
                  Compare in person or on a trusted call. Your safety number should match what they
                  see for you, and theirs should match what you see here.
                </Text>
              </View>

              {activeError !== '' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>
                  {activeError}
                </Text>
              )}

              {review ? (
                <>
                  <View style={styles.codeStack}>
                    <SafetyNumber label="Your safety number" value={review.ownFingerprint} />
                    <SafetyNumber label={contactSafetyLabel} value={review.fingerprint} />
                  </View>
                  <View style={styles.modalActions}>
                    <ActionButton
                      label={matchLabel}
                      icon="verify"
                      busy={mutatingAction === 'match'}
                      disabled={busy}
                      deferBusyFeedback
                      onPress={() => void runMutating('match', async (session) => {
                        await onMatch(review);
                        if (!mountedRef.current || session !== sessionRef.current) return;
                        hasFetchedForOpen.current = false;
                        setMismatchNotice(null);
                        setReview(undefined);
                        setInternalOpen(false);
                        onOpenChangeRef.current?.(false);
                      })}
                    />
                    <ActionButton
                      label={mismatchLabel}
                      variant="danger"
                      icon="warning"
                      busy={mutatingAction === 'mismatch'}
                      disabled={busy}
                      deferBusyFeedback
                      onPress={() => void runMutating('mismatch', async (session) => {
                        const cancelledCount = review.heldIds.length;
                        await onMismatch(review);
                        if (!mountedRef.current || session !== sessionRef.current) return;
                        hasFetchedForOpen.current = false;
                        setReview(undefined);
                        setInternalOpen(false);
                        setMismatchNotice({ cancelledCount });
                        onOpenChangeRef.current?.(false);
                      })}
                    />
                    <ActionButton
                      label="Not now"
                      variant="link"
                      disabled={modalDismissLocked}
                      deferBusyFeedback
                      onPress={closeModal}
                    />
                  </View>
                </>
              ) : comparing || (error === '' && mutatingAction !== null) ? (
                <View style={styles.loadingBlock}>
                  <LoadingIndicator color={colors.primary} />
                  <Text style={styles.loadingText}>Loading security codes…</Text>
                  <ActionButton
                    label="Not now"
                    variant="link"
                    disabled={modalDismissLocked}
                    deferBusyFeedback
                    onPress={closeModal}
                  />
                </View>
              ) : (
                <View style={styles.modalActions}>
                  <ActionButton
                    label="Try again"
                    icon="refresh"
                    disabled={busy}
                    deferBusyFeedback
                    onPress={() => void compare(false)}
                  />
                  <ActionButton
                    label="Not now"
                    variant="link"
                    disabled={modalDismissLocked}
                    deferBusyFeedback
                    onPress={closeModal}
                  />
                </View>
              )}
            </View>
          </ScrollView>
        </View>
      </PrivacyModal>
    </>
  );
}

const useStyles = themedStyles((colors) => StyleSheet.create({
  wrapper: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  banner: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: 14,
    gap: 12,
  },
  mismatchBanner: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.errorText,
    padding: 14,
    gap: 8,
  },
  bannerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bannerCopy: {
    flex: 1,
    gap: 4,
  },
  bannerTitle: {
    fontSize: 14,
    lineHeight: 20,
    fontFamily: LucidFonts.interSemiBold,
    color: colors.onSurface,
  },
  bannerSubtitle: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
  },
  mismatchText: {
    ...LucidTypeScale.bodyMdMedium,
    color: colors.onSurface,
    flex: 1,
  },
  dismissRow: {
    alignItems: 'flex-end',
  },
  bannerActions: {
    gap: 8,
  },
  errorText: {
    ...LucidTypeScale.bodyMdMedium,
    color: colors.errorText,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    padding: 20,
    gap: 16,
  },
  modalHeader: {
    alignItems: 'center',
    gap: 8,
  },
  modalIconBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceContainerHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    ...LucidTypeScale.titleMd,
    fontFamily: LucidFonts.manropeBold,
    color: colors.onSurface,
    textAlign: 'center',
  },
  modalExplainer: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
    textAlign: 'center',
  },
  codeStack: {
    gap: 12,
  },
  modalActions: {
    gap: 8,
    marginTop: 4,
  },
  loadingBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    gap: 10,
  },
  loadingText: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
  },
}));
