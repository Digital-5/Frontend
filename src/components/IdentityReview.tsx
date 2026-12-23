import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import ActionButton, { ActionRow } from './ActionButton';
import SafetyNumber from './SafetyNumber';
import { PrivacyModal } from './ScreenPrivacy';
import type { IdentityComparison, SafetyNumberQrResult } from '../service/Messenger';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';

const ERROR_COPY =
  'Could not complete the check. Review the current code and message status before trying again.';
const CANCEL_HELD_ERROR_COPY = 'Could not cancel held messages. Try again.';
const SIXTY_DIGITS_RE = /^\d{60}$/;
const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
} as const;

type MutatingAction = 'match' | 'mismatch' | 'clear' | 'cancelHeld' | 'verifyQr';
type MismatchNotice = { cancelledCount: number } | null;
type CheckFeedback = {
  kind: 'match' | 'mismatch' | 'info';
  message: string;
} | null;

function stripWhitespace(value: string): string {
  return value.replace(/\s+/g, '');
}

async function writeClipboardText(text: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    const writeText = globalThis.navigator?.clipboard?.writeText;
    if (typeof writeText === 'function') {
      await writeText.call(globalThis.navigator.clipboard, text);
      return true;
    }
  }
  const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
  return (await Clipboard.setStringAsync(text)) !== false;
}

async function readClipboardText(): Promise<string> {
  if (Platform.OS === 'web') {
    const readText = globalThis.navigator?.clipboard?.readText;
    if (typeof readText === 'function') {
      return (await readText.call(globalThis.navigator.clipboard)) ?? '';
    }
  }
  const Clipboard = require('expo-clipboard') as typeof import('expo-clipboard');
  return (await Clipboard.getStringAsync()) ?? '';
}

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

type ScannerProps = {
  contactName?: string;
  onScanned: (data: string) => void;
  onCancel: () => void;
  onError: (message: string) => void;
};

function SafetyNumberScanner({ contactName, onScanned, onCancel, onError }: ScannerProps) {
  const expoCamera = require('expo-camera') as typeof import('expo-camera');
  const { CameraView, useCameraPermissions } = expoCamera;
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const { height } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(Boolean(permission?.granted));
  const handledRef = useRef(false);
  const requestedRef = useRef(false);
  const modernListenerRef = useRef<{ remove: () => void } | null>(null);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    let active = true;
    const isModern = Boolean(CameraView?.isModernBarcodeScannerAvailable);
    if (isModern) {
      modernListenerRef.current?.remove();
      modernListenerRef.current = CameraView.onModernBarcodeScanned(({ data }) => {
        if (!active || handledRef.current) return;
        handledRef.current = true;
        modernListenerRef.current?.remove();
        modernListenerRef.current = null;
        void CameraView.dismissScanner().catch(() => undefined);
        onScannedRef.current(data);
      });
      void CameraView.launchScanner({ barcodeTypes: ['qr'] }).catch(() => {
        modernListenerRef.current?.remove();
        modernListenerRef.current = null;
        if (active && !handledRef.current) {
          onErrorRef.current('Could not open the QR scanner. Compare the 60-digit number instead.');
        }
      });
      return () => {
        active = false;
        modernListenerRef.current?.remove();
        modernListenerRef.current = null;
      };
    }

    if (permission?.granted) {
      setReady(true);
      return () => { active = false; };
    }
    if (requestedRef.current) {
      return () => { active = false; };
    }
    requestedRef.current = true;
    if (typeof requestPermission !== 'function') {
      onErrorRef.current('Camera access is unavailable. Compare the 60-digit number instead.');
      return () => { active = false; };
    }
    void requestPermission()
      .then((res) => {
        if (!active) return;
        if (res?.granted) {
          setReady(true);
        } else {
          onErrorRef.current(
            'Camera access was denied. Allow camera access in device settings or compare the 60-digit number manually.',
          );
        }
      })
      .catch(() => {
        if (active) {
          onErrorRef.current('Could not request camera access. Compare the 60-digit number instead.');
        }
      });
    return () => { active = false; };
  }, [CameraView, permission?.granted, requestPermission]);

  const cameraHeight = Math.min(260, Math.max(160, Math.round(height / 3)));

  return (
    <View style={styles.scannerBlock}>
      <Text style={styles.scannerHint}>
        Point your camera at {contactName ? `${contactName}’s` : 'your contact’s'} safety number QR code.
      </Text>
      {ready ? (
        <View style={[styles.cameraFrame, { height: cameraHeight }]}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }: { data: string }) => {
              if (handledRef.current) return;
              handledRef.current = true;
              onScannedRef.current(data);
            }}
          />
          <View pointerEvents="none" style={styles.cameraMarker} />
        </View>
      ) : (
        <View style={styles.loadingBlock}>
          <LoadingIndicator color={colors.primary} />
          <Text style={styles.loadingText}>Opening camera…</Text>
        </View>
      )}
      <ActionButton
        label="Cancel scan"
        variant="secondary"
        onPress={onCancel}
      />
    </View>
  );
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
  onClearVerification?: (comparison: IdentityComparison) => Promise<void>;
  onVerifyQr?: (scannedQr: string, comparison: IdentityComparison) => Promise<SafetyNumberQrResult>;
};

function mismatchMessage(cancelledCount: number): string {
  const guidance =
    'Confirm you opened the same chat on both phones, check via another trusted channel whether your contact switched phones or reinstalled, and avoid sending sensitive info until the numbers match.';
  if (cancelledCount > 0) {
    const cancelled =
      cancelledCount === 1
        ? '1 held message was cancelled.'
        : `${cancelledCount} held messages were cancelled.`;
    return `${cancelled} ${guidance}`;
  }
  return `Contact marked unverified. ${guidance}`;
}

function mismatchGuidance(contactName?: string): string {
  const who = contactName ? contactName : 'your contact';
  return `Confirm you opened the same chat on both phones, check via another trusted channel whether ${who} switched phones or reinstalled, and avoid sending sensitive info until the numbers match.`;
}

export function IdentityReview({
  isRequired,
  isVerified,
  hasHeld,
  contactName,
  open,
  onOpenChange,
  onCancelHeld,
  onCompare,
  onMatch,
  onMismatch,
  onClearVerification,
  onVerifyQr,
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
  const [scanning, setScanning] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<CheckFeedback>(null);
  const [localVerified, setLocalVerified] = useState(false);

  const mutatingRef = useRef<MutatingAction | null>(null);
  const compareSessionRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const sessionRef = useRef(0);
  const hasFetchedForOpen = useRef(false);
  const pendingOpenFetchRef = useRef(false);
  const scanningRef = useRef(false);
  scanningRef.current = scanning;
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
  const modalDismissLocked =
    mutatingAction === 'match' ||
    mutatingAction === 'mismatch' ||
    mutatingAction === 'clear' ||
    mutatingAction === 'verifyQr';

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
        setScanning(false);
        setCheckFeedback(null);
        setLocalVerified(false);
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
    setCheckFeedback(null);
    setScanning(false);
    setLocalVerified(false);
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
      setScanning(false);
      setCheckFeedback(null);
      setLocalVerified(false);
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
    if (
      mutatingRef.current === 'match' ||
      mutatingRef.current === 'mismatch' ||
      mutatingRef.current === 'clear' ||
      mutatingRef.current === 'verifyQr'
    ) {
      return;
    }
    sessionRef.current += 1;
    if (compareSessionRef.current !== null) {
      compareSessionRef.current = null;
      setComparing(false);
    }
    hasFetchedForOpen.current = false;
    pendingOpenFetchRef.current = false;
    setScanning(false);
    setCheckFeedback(null);
    setLocalVerified(false);
    setReview(undefined);
    setError('');
    setInternalOpen(false);
    onOpenChangeRef.current?.(false);
  }, []);

  const handleRequestClose = useCallback(() => {
    if (scanningRef.current) {
      setScanning(false);
      return;
    }
    closeModal();
  }, [closeModal]);

  const showBanner = isRequired || hasHeld;
  const activeError = error || cancelHeldError;
  const showInlineError = !modalVisible && activeError !== '';
  const showInline = showBanner || mismatchNotice !== null || showInlineError;

  if (!showInline && !modalVisible) return null;

  const count = review?.heldIds.length ?? 0;
  const effectiveVerified = (isVerified || localVerified) && !isRequired;
  const safetyLabel = contactName ? `Safety number with ${contactName}` : 'Conversation safety number';
  const qrA11yLabel = contactName ? `Safety number QR code for ${contactName}` : 'Safety number QR code';
  const matchLabel = count > 0
    ? `Mark as verified — send ${count} held message${count === 1 ? '' : 's'}`
    : 'Mark as verified';
  const mismatchLabel = count > 0 ? 'Numbers don’t match — cancel' : 'Numbers don’t match';

  const handleCopyCode = async () => {
    const activeReview = reviewRef.current;
    if (!activeReview || busy) return;
    const session = sessionRef.current;
    try {
      const copied = await writeClipboardText(activeReview.safetyNumber);
      if (!mountedRef.current || session !== sessionRef.current || reviewRef.current !== activeReview) return;
      setCheckFeedback({
        kind: 'info',
        message: copied ? 'Safety number copied.' : 'Could not copy safety number.',
      });
    } catch {
      if (mountedRef.current && session === sessionRef.current && reviewRef.current === activeReview) {
        setCheckFeedback({ kind: 'info', message: 'Could not copy safety number.' });
      }
    }
  };

  const handleCompareClipboard = async () => {
    const activeReview = reviewRef.current;
    if (!activeReview || mutatingRef.current !== null || compareSessionRef.current !== null) return;
    const session = sessionRef.current;
    let raw: string;
    try {
      raw = await readClipboardText();
    } catch {
      if (mountedRef.current && session === sessionRef.current && reviewRef.current === activeReview) {
        setCheckFeedback({
          kind: 'info',
          message: 'Could not read clipboard. Copy the code from your contact and try again.',
        });
      }
      return;
    }
    if (!mountedRef.current || session !== sessionRef.current || reviewRef.current !== activeReview) return;
    const pasted = stripWhitespace(raw);
    const expected = stripWhitespace(activeReview.safetyNumber);
    if (!SIXTY_DIGITS_RE.test(pasted)) {
      setCheckFeedback({
        kind: 'info',
        message: 'Clipboard does not contain a 60-digit safety number.',
      });
      return;
    }
    if (pasted !== expected) {
      setCheckFeedback({
        kind: 'mismatch',
        message: `Clipboard code doesn’t match. ${mismatchGuidance(contactName)}`,
      });
      return;
    }
    if (activeReview.heldIds.length > 0) {
      const heldCount = activeReview.heldIds.length;
      setCheckFeedback({
        kind: 'match',
        message: `Safety number matches clipboard. Tap Mark as verified below to send ${heldCount} held message${heldCount === 1 ? '' : 's'}.`,
      });
      return;
    }
    if (effectiveVerified) {
      setCheckFeedback({
        kind: 'match',
        message: 'Safety number matches clipboard. This chat is verified.',
      });
      return;
    }
    await runMutating('match', async (session) => {
      await onMatch(activeReview);
      if (!mountedRef.current || session !== sessionRef.current) return;
      setLocalVerified(true);
      setMismatchNotice(null);
      setCheckFeedback({
        kind: 'match',
        message: 'Safety number matches clipboard. Contact marked as verified.',
      });
    });
  };

  const handleQrScanned = (data: string) => {
    const activeReview = reviewRef.current;
    setScanning(false);
    if (!activeReview || !onVerifyQr) return;
    void runMutating('verifyQr', async (session) => {
      const result = await onVerifyQr(data, activeReview);
      if (!mountedRef.current || session !== sessionRef.current) return;
      if (result === 'match') {
        if (!effectiveVerified || activeReview.heldIds.length > 0) {
          await onMatch(activeReview);
          if (!mountedRef.current || session !== sessionRef.current) return;
          if (activeReview.heldIds.length > 0) {
            hasFetchedForOpen.current = false;
            setMismatchNotice(null);
            setCheckFeedback(null);
            setLocalVerified(false);
            setReview(undefined);
            setInternalOpen(false);
            onOpenChangeRef.current?.(false);
            return;
          }
          setLocalVerified(true);
          setMismatchNotice(null);
          setCheckFeedback({
            kind: 'match',
            message: 'QR code matches. Contact marked as verified.',
          });
        } else {
          setCheckFeedback({
            kind: 'match',
            message: 'QR code matches. This chat is verified.',
          });
        }
        return;
      }
      if (result === 'mismatch') {
        setCheckFeedback({
          kind: 'mismatch',
          message: `QR code doesn’t match. ${mismatchGuidance(contactName)}`,
        });
        return;
      }
      setCheckFeedback({
        kind: 'info',
        message: `That QR code is not a D5 safety number. Ask ${contactName || 'your contact'} to open Verify safety number in this chat.`,
      });
    });
  };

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
                      Privacy check recommended — check this contact’s safety number before sending.
                    </Text>
                  )}
                  {isRequired && !hasHeld && (
                    <Text style={styles.bannerSubtitle}>
                      Security code changed. This usually means a new phone or reinstall.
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
                  label="Verify safety number"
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
        onRequestClose={handleRequestClose}
      >
        <View
          style={styles.modalBackdrop}
          accessibilityViewIsModal
          onAccessibilityEscape={handleRequestClose}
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
            <View style={styles.modalCard} aria-label="Verify safety number">
              <View style={styles.modalHeader}>
                <View {...DECORATIVE_ICON_PROPS} style={styles.modalIconBadge}>
                  <Ionicons
                    name={effectiveVerified ? 'shield-checkmark' : 'shield-checkmark-outline'}
                    size={26}
                    color={effectiveVerified ? colors.tertiaryText : colors.primary}
                    {...DECORATIVE_ICON_PROPS}
                  />
                </View>
                <Text accessibilityRole="header" style={styles.modalTitle}>
                  Verify safety number
                </Text>
                {effectiveVerified && (
                  <View style={styles.verifiedPill}>
                    <Ionicons name="shield-checkmark" size={14} color={colors.tertiaryText} {...DECORATIVE_ICON_PROPS} />
                    <Text style={styles.verifiedPillText}>Verified</Text>
                  </View>
                )}
                <Text style={styles.modalExplainer}>
                  You and {contactName || 'this contact'} see the exact same safety number. Scan the QR code
                  in person, or compare remotely by copying the code or alternating halves (first 2 rows, then
                  last 2 rows) on a trusted call.
                </Text>
              </View>

              {activeError !== '' && (
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.errorText}>
                  {activeError}
                </Text>
              )}

              {checkFeedback && (
                <View
                  style={[
                    styles.feedbackBox,
                    checkFeedback.kind === 'match' && styles.feedbackMatch,
                    checkFeedback.kind === 'mismatch' && styles.feedbackMismatch,
                  ]}
                >
                  <Ionicons
                    name={
                      checkFeedback.kind === 'match'
                        ? 'shield-checkmark'
                        : checkFeedback.kind === 'mismatch'
                          ? 'alert-circle-outline'
                          : 'information-circle-outline'
                    }
                    size={18}
                    color={
                      checkFeedback.kind === 'match'
                        ? colors.tertiaryText
                        : checkFeedback.kind === 'mismatch'
                          ? colors.errorText
                          : colors.primary
                    }
                    {...DECORATIVE_ICON_PROPS}
                  />
                  <Text
                    accessibilityRole={checkFeedback.kind === 'mismatch' ? 'alert' : undefined}
                    accessibilityLiveRegion="polite"
                    style={[
                      styles.feedbackText,
                      checkFeedback.kind === 'match' && styles.feedbackMatchText,
                      checkFeedback.kind === 'mismatch' && styles.feedbackMismatchText,
                    ]}
                  >
                    {checkFeedback.message}
                  </Text>
                </View>
              )}

              {review ? (
                scanning ? (
                  <SafetyNumberScanner
                    contactName={contactName}
                    onScanned={handleQrScanned}
                    onCancel={() => setScanning(false)}
                    onError={(message) => {
                      setScanning(false);
                      setCheckFeedback({ kind: 'info', message });
                    }}
                  />
                ) : (
                  <>
                    <SafetyNumber
                      label={safetyLabel}
                      value={review.safetyNumber}
                      qrValue={review.qrPayload}
                      qrAccessibilityLabel={qrA11yLabel}
                    />
                    <View style={styles.assistActions}>
                      {onVerifyQr && (
                        <ActionButton
                          label="Scan QR code"
                          icon="scan-code"
                          variant="secondary"
                          busy={mutatingAction === 'verifyQr'}
                          disabled={busy}
                          deferBusyFeedback
                          onPress={() => {
                            setCheckFeedback(null);
                            setScanning(true);
                          }}
                        />
                      )}
                      <ActionRow minActionWidth={124}>
                        <ActionButton
                          label="Copy code"
                          icon="copy"
                          variant="secondary"
                          disabled={busy}
                          deferBusyFeedback
                          onPress={() => void handleCopyCode()}
                        />
                        <ActionButton
                          label="Compare with clipboard"
                          icon="paste"
                          variant="secondary"
                          disabled={busy}
                          deferBusyFeedback
                          onPress={() => void handleCompareClipboard()}
                        />
                      </ActionRow>
                    </View>
                    <View style={styles.modalActions}>
                      {(!effectiveVerified || count > 0) ? (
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
                            setCheckFeedback(null);
                            setLocalVerified(false);
                            setReview(undefined);
                            setInternalOpen(false);
                            onOpenChangeRef.current?.(false);
                          })}
                        />
                      ) : onClearVerification ? (
                        <ActionButton
                          label="Clear verification"
                          icon="dismiss"
                          variant="secondary"
                          busy={mutatingAction === 'clear'}
                          disabled={busy}
                          deferBusyFeedback
                          onPress={() => void runMutating('clear', async (session) => {
                            await onClearVerification(review);
                            if (!mountedRef.current || session !== sessionRef.current) return;
                            hasFetchedForOpen.current = false;
                            setCheckFeedback(null);
                            setLocalVerified(false);
                            setReview(undefined);
                            setInternalOpen(false);
                            onOpenChangeRef.current?.(false);
                          })}
                        />
                      ) : null}

                      {(!effectiveVerified || count > 0 || checkFeedback?.kind === 'mismatch') && (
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
                            setCheckFeedback(null);
                            setLocalVerified(false);
                            setReview(undefined);
                            setInternalOpen(false);
                            setMismatchNotice({ cancelledCount });
                            onOpenChangeRef.current?.(false);
                          })}
                        />
                      )}
                      <ActionButton
                        label="Not now"
                        variant="link"
                        disabled={modalDismissLocked}
                        deferBusyFeedback
                        onPress={closeModal}
                      />
                    </View>
                  </>
                )
              ) : comparing || (error === '' && mutatingAction !== null) ? (
                <View style={styles.loadingBlock}>
                  <LoadingIndicator color={colors.primary} />
                  <Text style={styles.loadingText}>Loading safety number…</Text>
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
  verifiedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: colors.accentChipBorder,
  },
  verifiedPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: LucidFonts.interSemiBold,
    color: colors.tertiaryText,
  },
  modalExplainer: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
    textAlign: 'center',
  },
  feedbackBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    backgroundColor: colors.surfaceContainerHigh,
  },
  feedbackMatch: {
    borderColor: colors.tertiaryText,
  },
  feedbackMismatch: {
    borderColor: colors.errorText,
  },
  feedbackText: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurface,
    flex: 1,
  },
  feedbackMatchText: {
    color: colors.tertiaryText,
    fontFamily: LucidFonts.interSemiBold,
  },
  feedbackMismatchText: {
    color: colors.errorText,
    fontFamily: LucidFonts.interMedium,
  },
  assistActions: {
    gap: 8,
  },
  scannerBlock: {
    gap: 12,
  },
  scannerHint: {
    ...LucidTypeScale.bodyMd,
    color: colors.onSurfaceVariant,
    textAlign: 'center',
  },
  cameraFrame: {
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraMarker: {
    height: '72%',
    aspectRatio: 1,
    maxWidth: 180,
    maxHeight: 180,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.75)',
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
