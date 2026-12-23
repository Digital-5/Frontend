import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Camera, CameraView, type PermissionResponse } from 'expo-camera';
import Svg, { Path } from 'react-native-svg';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';
import ActionButton from './ActionButton';
import Icon from './Icon';

export type QrScannerProps = {
  hint: string;
  onScan: (_data: string) => void;
  onCancel: () => void;
  /** Return a user-facing error message to reject a QR code inline without leaving the scanner. */
  validate?: (_data: string) => string | null;
  cancelTestID?: string;
  cancelLabel?: string;
};

type Status =
  | 'checking'
  | 'paused'
  | 'refreshing'
  | 'ready'
  | 'denied'
  | 'blocked'
  | 'failed'
  | 'settingsFailed'
  | 'scanned';

type BracketFeedback = 'idle' | 'confirmed' | 'error';

export type ViewfinderLayout = {
  width: number;
  height: number;
  frameSize: number;
  frameLeft: number;
  frameTop: number;
  frameCenterY: number;
  topPillTop: number;
  dockBottom: number;
  dockTop: number;
};

export const SCRIM_COLOR = 'rgba(0, 0, 0, 0.55)';
export const BRACKET_STROKE_WIDTH = 3.5;
export const BRACKET_CORNER_RADIUS = 18;
export const SCANNER_COOLDOWN_MS = 1500;
export const CONFIRM_BEAT_MS = 150;

const OVERLAY_WHITE = '#FFFFFF';
const CONFIRMED_GREEN = '#22C55E';
const TOP_PILL_TOP = 16;
const DEFAULT_PILL_HEIGHT = 40;
const MIN_PILL_CLEARANCE = 16;
const DOCK_BOTTOM_OFFSET = 22;
const DOCK_HEIGHT = 52;
const DOCK_CLEARANCE = 16;
const FRAME_SHORT_EDGE_RATIO = 0.64;
const MIN_FRAME_SIZE = 220;
const MAX_FRAME_SIZE = 280;
const OPTICAL_LIFT_RATIO = 0.03;

const DECORATIVE_HIDE = {
  accessible: false,
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
};

/**
 * Computes optical-center 1:1 viewfinder geometry inside the scanner canvas:
 * - Square size: 64% of short edge, clamped to 220–280dp (and bounded by available space on compact/landscape screens).
 * - Vertical position: centered in the safe area above the bottom thumb-zone dock with a slight upward optical lift
 *   (~39–43% of viewport height on standard phones), clamped >= 16dp below the top instruction pill.
 */
export function computeViewfinderLayout(
  width: number,
  height: number,
  bottomInset: number,
  pillHeight = DEFAULT_PILL_HEIGHT,
): ViewfinderLayout {
  const safeWidth = Math.max(200, Math.round(width));
  const safeHeight = Math.max(280, Math.round(height));
  const safeBottom = Math.max(0, Math.round(bottomInset));
  const shortEdge = Math.min(safeWidth, safeHeight);

  const dockBottom = Math.max(20, safeBottom + DOCK_BOTTOM_OFFSET);
  const dockTop = safeHeight - dockBottom - DOCK_HEIGHT;
  const dockReserved = dockBottom + DOCK_HEIGHT + DOCK_CLEARANCE;
  const minFrameTop = TOP_PILL_TOP + Math.max(DEFAULT_PILL_HEIGHT, Math.ceil(pillHeight)) + MIN_PILL_CLEARANCE;

  const targetSize = Math.min(MAX_FRAME_SIZE, Math.max(MIN_FRAME_SIZE, Math.round(shortEdge * FRAME_SHORT_EDGE_RATIO)));
  const maxVerticalSize = Math.max(120, safeHeight - minFrameTop - dockReserved);
  const maxHorizontalSize = Math.max(120, safeWidth - 32);
  const frameSize = Math.min(targetSize, maxHorizontalSize, maxVerticalSize);

  const safeCanvasHeight = Math.max(frameSize, safeHeight - dockReserved);
  const safeCenterY = safeCanvasHeight / 2;
  const opticalLift = Math.round(safeHeight * OPTICAL_LIFT_RATIO);
  const idealTop = Math.round(safeCenterY - opticalLift - frameSize / 2);
  const maxFrameTop = Math.max(minFrameTop, safeHeight - dockReserved - frameSize);
  const frameTop = Math.max(minFrameTop, Math.min(maxFrameTop, idealTop));
  const frameLeft = Math.round((safeWidth - frameSize) / 2);

  return {
    width: safeWidth,
    height: safeHeight,
    frameSize,
    frameLeft,
    frameTop,
    frameCenterY: frameTop + frameSize / 2,
    topPillTop: TOP_PILL_TOP,
    dockBottom,
    dockTop,
  };
}

function buildOverlayPaths(layout: ViewfinderLayout) {
  const { width, height, frameLeft: x, frameTop: y, frameSize: s } = layout;
  const r = Math.min(BRACKET_CORNER_RADIUS, Math.floor(s / 6));
  const arm = Math.max(r + 12, Math.round(s * 0.13));
  const x2 = x + s;
  const y2 = y + s;

  const innerCutout =
    `M${x + r} ${y}` +
    ` H${x2 - r} Q${x2} ${y} ${x2} ${y + r}` +
    ` V${y2 - r} Q${x2} ${y2} ${x2 - r} ${y2}` +
    ` H${x + r} Q${x} ${y2} ${x} ${y2 - r}` +
    ` V${y + r} Q${x} ${y} ${x + r} ${y} Z`;
  const scrimPath = `M0 0 H${width} V${height} H0 Z ${innerCutout}`;

  const bracketsPath = [
    `M${x} ${y + arm} V${y + r} Q${x} ${y} ${x + r} ${y} H${x + arm}`,
    `M${x2 - arm} ${y} H${x2 - r} Q${x2} ${y} ${x2} ${y + r} V${y + arm}`,
    `M${x2} ${y2 - arm} V${y2 - r} Q${x2} ${y2} ${x2 - r} ${y2} H${x2 - arm}`,
    `M${x + arm} ${y2} H${x + r} Q${x} ${y2} ${x} ${y2 - r} V${y2 - arm}`,
  ].join(' ');

  return { scrimPath, bracketsPath };
}

// A system dialog can outlive a preview or temporarily background the app.
// Share only the outstanding request, never the resulting grant.
let pendingRequest: Promise<PermissionResponse> | undefined;

function requestCameraAccess() {
  pendingRequest ??= Camera.requestCameraPermissionsAsync().finally(() => { pendingRequest = undefined; });
  return pendingRequest;
}

function scannerError(status: Status) {
  switch (status) {
    case 'failed':
      return 'Could not start the camera. Close any other app using it and try again.';
    case 'settingsFailed':
      return 'Could not open settings. Allow camera access for D5 in device settings, then try again.';
    case 'blocked':
    case 'denied':
      if (Platform.OS === 'web') return 'Allow camera access in your browser settings to scan a QR code.';
      return status === 'blocked'
        ? 'Allow camera access for D5 in device settings to scan a QR code.'
        : 'D5 needs camera access to scan a QR code.';
    default:
      return null;
  }
}

/** Unified in-app QR scanner shared across D5 scanning flows. */
export default function QrScanner({
  hint,
  onScan,
  onCancel,
  validate,
  cancelTestID,
  cancelLabel = 'Cancel',
}: QrScannerProps) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const { bottom = 0 } = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const isAppActive = () => (AppState?.currentState ?? 'active') === 'active';
  const [status, setStatus] = useState<Status>(() => (isAppActive() ? 'checking' : 'paused'));

  useEffect(() => {
    const subscription = AppState?.addEventListener?.('change', state => {
      setStatus(previous => {
        if (previous === 'scanned') return previous;
        if (state !== 'active') return 'paused';
        // Returning from Settings may grant or revoke access. Never prompt on resume.
        return previous === 'paused' ? 'refreshing' : previous;
      });
    });
    return () => subscription?.remove?.();
  }, []);

  useEffect(() => {
    if (status !== 'checking' && status !== 'refreshing') return;
    let cancelled = false;
    const isCurrent = () => !cancelled && isAppActive();
    async function checkCamera() {
      try {
        const pending = pendingRequest;
        let permission = await (pending ?? Camera.getCameraPermissionsAsync());
        if (!isCurrent()) return;
        // Expo SDK 54 infers canAskAgain from Android's rationale flag. After a one-time
        // grant expires it can be false, so let Android decide on an explicit scan/retry.
        const supportsOneTime = Platform.OS === 'android' && Number(Platform.Version) >= 30;
        if (!pending && !permission.granted && (permission.canAskAgain || supportsOneTime)) {
          if (status === 'refreshing') {
            setStatus('denied');
            return;
          }
          permission = await requestCameraAccess();
        }
        if (isCurrent()) setStatus(permission.granted ? 'ready' : permission.canAskAgain ? 'denied' : 'blocked');
      } catch {
        if (isCurrent()) setStatus('failed');
      }
    }
    void checkCamera();
    return () => { cancelled = true; };
  }, [status]);

  if (status === 'ready') {
    return (
      <Preview
        hint={hint}
        validate={validate}
        cancelTestID={cancelTestID}
        cancelLabel={cancelLabel}
        onCancel={onCancel}
        onError={() => setStatus('failed')}
        onScan={data => {
          setStatus('scanned');
          onScan(data);
        }}
      />
    );
  }

  const canOpenSettings = status === 'blocked' && Platform.OS !== 'web';
  const error = scannerError(status);
  const progress = status === 'scanned' ? 'Reading QR code…' : 'Checking camera access…';

  return (
    <View style={[styles.stateContainer, { paddingBottom: Math.max(24, bottom + 24) }]}>
      <View style={styles.stateCard}>
        {error ? (
          <>
            <View {...DECORATIVE_HIDE} style={styles.badge}>
              <Icon name="camera" color={colors.primary} />
            </View>
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.message}>{error}</Text>
            {canOpenSettings ? (
              <ActionButton
                label="Open settings"
                icon="settings"
                onPress={() => {
                  const openPromise = Linking?.openSettings?.();
                  if (openPromise) {
                    void openPromise.catch(() => setStatus('settingsFailed'));
                  } else {
                    setStatus('settingsFailed');
                  }
                }}
              />
            ) : (
              <ActionButton label="Try again" icon="refresh" onPress={() => setStatus('checking')} />
            )}
          </>
        ) : (
          <View accessible accessibilityRole="progressbar" accessibilityLabel={progress} style={styles.progress}>
            <View {...DECORATIVE_HIDE}>
              {reducedMotion
                ? <Icon name="clock" size={20} color={colors.primary} />
                : <ActivityIndicator accessible={false} color={colors.primary} />}
            </View>
            <Text style={styles.message}>{progress}</Text>
          </View>
        )}
        <ActionButton
          testID={cancelTestID}
          label={cancelLabel}
          icon="arrow-left"
          variant="secondary"
          onPress={onCancel}
        />
      </View>
    </View>
  );
}

type PreviewProps = {
  hint: string;
  validate?: (_data: string) => string | null;
  cancelTestID?: string;
  cancelLabel: string;
  onCancel: () => void;
  onScan: (_data: string) => void;
  onError: () => void;
};

function Preview({ hint, validate, cancelTestID, cancelLabel, onCancel, onScan, onError }: PreviewProps) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const { bottom = 0 } = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();

  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [pillHeight, setPillHeight] = useState(DEFAULT_PILL_HEIGHT);
  const [torchOn, setTorchOn] = useState(false);
  const [feedback, setFeedback] = useState<BracketFeedback>('idle');
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Native events can arrive in a burst, or after this preview was replaced by a retry.
  const live = useRef(true);
  const lastRejectedRef = useRef<{ data: string; at: number } | null>(null);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (confirmTimerRef.current !== null) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      if (errorTimerRef.current !== null) {
        clearTimeout(errorTimerRef.current);
        errorTimerRef.current = null;
      }
    };
  }, []);

  const canvasWidth = measured?.width ?? winWidth;
  const canvasHeight = measured?.height ?? winHeight;
  const layout = computeViewfinderLayout(canvasWidth, canvasHeight, bottom, pillHeight);
  const { scrimPath, bracketsPath } = buildOverlayPaths(layout);
  const spaceBelowFrame = layout.dockTop - (layout.frameTop + layout.frameSize + 16);
  const errorBannerPosition =
    spaceBelowFrame >= 48
      ? { top: layout.frameTop + layout.frameSize + 16, maxHeight: Math.max(48, spaceBelowFrame - 8) }
      : { bottom: layout.dockBottom + DOCK_HEIGHT + 12 };

  const bracketColor =
    feedback === 'confirmed'
      ? CONFIRMED_GREEN
      : feedback === 'error'
        ? colors.error
        : OVERLAY_WHITE;

  const handleMountError = () => {
    if (!live.current) return;
    live.current = false;
    setTorchOn(false);
    onErrorRef.current();
  };

  const handleBarcodeScanned = ({ data }: { data: string }) => {
    if (!live.current) return;
    const now = Date.now();

    if (validateRef.current) {
      const last = lastRejectedRef.current;
      if (last && last.data === data && now - last.at < SCANNER_COOLDOWN_MS) {
        return;
      }
      const rejection = validateRef.current(data);
      if (rejection) {
        lastRejectedRef.current = { data, at: now };
        setInlineError(rejection);
        setFeedback('error');
        if (errorTimerRef.current !== null) clearTimeout(errorTimerRef.current);
        errorTimerRef.current = setTimeout(() => {
          errorTimerRef.current = null;
          if (live.current) setFeedback('idle');
        }, SCANNER_COOLDOWN_MS);
        return;
      }
    }

    // Synchronous ref lock prevents duplicate reads from burst camera frames.
    live.current = false;
    lastRejectedRef.current = null;
    if (errorTimerRef.current !== null) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
    setInlineError(null);
    setTorchOn(false);
    setFeedback('confirmed');

    if (reducedMotionRef.current) {
      onScanRef.current(data);
      return;
    }

    confirmTimerRef.current = setTimeout(() => {
      confirmTimerRef.current = null;
      onScanRef.current(data);
    }, CONFIRM_BEAT_MS);
  };

  return (
    <View
      testID="qr-scanner-canvas"
      style={styles.canvas}
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        if (width > 0 && height > 0) {
          setMeasured(prev => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
        }
      }}
    >
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torchOn}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onMountError={handleMountError}
        onBarcodeScanned={handleBarcodeScanned}
      />

      <View pointerEvents="none" style={StyleSheet.absoluteFill} {...DECORATIVE_HIDE}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          preserveAspectRatio="none"
        >
          <Path
            testID="qr-scanner-scrim"
            d={scrimPath}
            fill={SCRIM_COLOR}
            fillRule="evenodd"
          />
          <Path
            testID="qr-scanner-brackets"
            d={bracketsPath}
            fill="none"
            stroke={bracketColor}
            strokeWidth={BRACKET_STROKE_WIDTH}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>

      {/* 1-line translucent dark instruction pill ABOVE the viewfinder */}
      <View pointerEvents="none" style={[styles.topPillContainer, { top: layout.topPillTop }]}>
        <View
          testID="qr-scanner-hint-pill"
          style={styles.topPill}
          onLayout={({ nativeEvent }) => {
            const measuredHeight = Math.ceil(nativeEvent.layout.height);
            if (measuredHeight > 0 && measuredHeight !== pillHeight) {
              setPillHeight(measuredHeight);
            }
          }}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            accessibilityLiveRegion="polite"
            style={styles.topPillText}
          >
            {hint}
          </Text>
        </View>
      </View>

      {/* Optional dynamic inline error banner BELOW the viewfinder */}
      {!!inlineError && (
        <View
          testID="qr-scanner-error-banner"
          style={[styles.errorBannerWrap, errorBannerPosition]}
        >
          <View style={styles.errorBanner}>
            <View {...DECORATIVE_HIDE}>
              <Icon name="warning" size={18} color={OVERLAY_WHITE} />
            </View>
            <Text
              testID="qr-scanner-inline-error"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={styles.errorBannerText}
            >
              {inlineError}
            </Text>
          </View>
        </View>
      )}

      {/* Bottom thumb-zone dock (20–24dp above bottom inset) */}
      <View testID="qr-scanner-dock" style={[styles.dock, { bottom: layout.dockBottom }]}>
        {Platform.OS !== 'web' && (
          <TouchableOpacity
            testID="qr-scanner-torch"
            accessible
            accessibilityRole="button"
            accessibilityLabel={torchOn ? 'Turn off flashlight' : 'Turn on flashlight'}
            accessibilityState={{ selected: torchOn }}
            onPress={() => setTorchOn(on => !on)}
            activeOpacity={0.75}
            style={[styles.torchButton, torchOn && styles.torchButtonActive]}
          >
            <View {...DECORATIVE_HIDE}>
              <Icon
                name={torchOn ? 'flashlight' : 'flashlight-outline'}
                size={22}
                color={torchOn ? '#000000' : OVERLAY_WHITE}
              />
            </View>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          testID={cancelTestID}
          accessible
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
          onPress={onCancel}
          activeOpacity={0.75}
          style={styles.cancelDockButton}
        >
          <View {...DECORATIVE_HIDE}>
            <Icon name="arrow-left" size={18} color={OVERLAY_WHITE} />
          </View>
          <Text numberOfLines={1} style={styles.cancelDockLabel}>{cancelLabel}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  canvas: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
    backgroundColor: colors.privacyCover,
  },
  stateContainer: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  stateCard: {
    width: '100%',
    maxWidth: 448,
    gap: 16,
  },
  progress: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 24,
  },
  message: {
    ...LucidTypeScale.bodyMdMedium,
    textAlign: 'center',
    color: colors.onSurface,
  },
  badge: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceContainerHigh,
  },
  topPillContainer: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  topPill: {
    backgroundColor: SCRIM_COLOR,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 8,
    maxWidth: '100%',
  },
  topPillText: {
    ...LucidTypeScale.bodyMdMedium,
    color: OVERLAY_WHITE,
    textAlign: 'center',
  },
  errorBannerWrap: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: 400,
    backgroundColor: 'rgba(167, 1, 56, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255, 178, 185, 0.45)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerText: {
    ...LucidTypeScale.bodyMdMedium,
    color: OVERLAY_WHITE,
    flexShrink: 1,
  },
  dock: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  torchButton: {
    width: 52,
    height: 52,
    minWidth: 48,
    minHeight: 48,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: SCRIM_COLOR,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  torchButtonActive: {
    backgroundColor: OVERLAY_WHITE,
    borderColor: OVERLAY_WHITE,
  },
  cancelDockButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    minWidth: 48,
    height: 52,
    paddingHorizontal: 20,
    borderRadius: 26,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    flexShrink: 1,
  },
  cancelDockLabel: {
    fontFamily: LucidFonts.interSemiBold,
    fontSize: 15,
    lineHeight: 20,
    color: OVERLAY_WHITE,
    flexShrink: 1,
  },
}));
