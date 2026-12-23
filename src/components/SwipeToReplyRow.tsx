import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  PanResponder,
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { useReducedMotion } from '../theme/reducedMotion';
import { themedStyles, useTheme } from '../theme/useTheme';

const useFallbackReducedMotion = () => false;
const useSafeReducedMotion =
  typeof AccessibilityInfo?.isReduceMotionEnabled === 'function'
    ? useReducedMotion
    : useFallbackReducedMotion;

export const SWIPE_REPLY_THRESHOLD = 56;
export const SWIPE_REPLY_MAX_DRAG = 80;
export const SWIPE_START_MIN_DX = 12;
export const SWIPE_MAX_DY = 20;
export const SWIPE_HORIZONTAL_RATIO = 1.5;
export const IOS_BACK_GESTURE_EDGE = 28;

/**
 * Decides whether a move gesture should claim the row for swipe-to-reply.
 * Keeps vertical scrolling, taps, left swipes, and iOS edge back-swipes untouched.
 */
export function shouldStartSwipeReply(dx: number, dy: number, startX?: number): boolean {
  if (startX !== undefined && startX < IOS_BACK_GESTURE_EDGE) return false;
  if (dx <= SWIPE_START_MIN_DX) return false;
  if (Math.abs(dy) >= SWIPE_MAX_DY) return false;
  return Math.abs(dx) > Math.abs(dy) * SWIPE_HORIZONTAL_RATIO;
}

/**
 * Maps raw horizontal drag distance to visual offset:
 * tracks 1:1 up to the reply threshold, then smoothly rubber-bands toward max drag.
 */
export function computeSwipeOffset(dx: number): number {
  if (dx <= 0) return 0;
  if (dx <= SWIPE_REPLY_THRESHOLD) return dx;
  const extra = dx - SWIPE_REPLY_THRESHOLD;
  const headroom = SWIPE_REPLY_MAX_DRAG - SWIPE_REPLY_THRESHOLD;
  return SWIPE_REPLY_THRESHOLD + headroom * (1 - Math.exp(-extra / (headroom * 2)));
}

function resolveTouchStartX(
  evt: GestureResponderEvent | undefined,
  gestureState: Pick<PanResponderGestureState, 'dx' | 'x0' | 'moveX'>,
  capturedStartX: number | undefined,
): number | undefined {
  if (capturedStartX !== undefined) return capturedStartX;
  if (typeof gestureState.x0 === 'number' && gestureState.x0 > 0) return gestureState.x0;
  if (typeof gestureState.moveX === 'number' && gestureState.moveX > 0) {
    return gestureState.moveX - gestureState.dx;
  }
  const pageX = evt?.nativeEvent?.pageX;
  if (typeof pageX === 'number' && Number.isFinite(pageX)) {
    return pageX - gestureState.dx;
  }
  return undefined;
}

type SwipeToReplyRowProps = {
  children: ReactNode;
  onReply: () => void;
  highlighted?: boolean;
  enabled?: boolean;
  testID?: string;
};

/**
 * Wraps a chat message bubble with a right-swipe gesture to start replying
 * and optional jump-to-original highlight styling.
 */
export function SwipeToReplyRow({
  children,
  onReply,
  highlighted = false,
  enabled = true,
  testID,
}: SwipeToReplyRowProps) {
  const mode = useTheme();
  const LucidColors = palettes[mode];
  const styles = useStyles();
  const reducedMotion = useSafeReducedMotion();
  const translateX = useRef(new Animated.Value(0)).current;
  const onReplyRef = useRef(onReply);
  const enabledRef = useRef(enabled);
  const reducedMotionRef = useRef(reducedMotion);
  const isDraggingRef = useRef(false);
  const reachedThresholdRef = useRef(false);
  const touchStartXRef = useRef<number | undefined>(undefined);
  const [thresholdReached, setThresholdReached] = useState(false);

  onReplyRef.current = onReply;
  enabledRef.current = enabled;
  reducedMotionRef.current = reducedMotion;

  useEffect(() => {
    if (enabled) return;
    isDraggingRef.current = false;
    touchStartXRef.current = undefined;
    if (reachedThresholdRef.current) {
      reachedThresholdRef.current = false;
      setThresholdReached(false);
    }
    translateX.stopAnimation?.();
    translateX.setValue(0);
  }, [enabled, translateX]);

  useEffect(() => () => {
    translateX.stopAnimation?.();
  }, [translateX]);

  const panResponder = useMemo(() => {
    const resetPosition = () => {
      isDraggingRef.current = false;
      touchStartXRef.current = undefined;
      if (reachedThresholdRef.current) {
        reachedThresholdRef.current = false;
        setThresholdReached(false);
      }
      if (reducedMotionRef.current) {
        translateX.stopAnimation?.();
        translateX.setValue(0);
      } else {
        Animated.spring(translateX, {
          toValue: 0,
          tension: 120,
          friction: 14,
          useNativeDriver: Platform?.OS !== 'web',
        }).start();
      }
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: (evt) => {
        const pageX = evt?.nativeEvent?.pageX;
        touchStartXRef.current =
          typeof pageX === 'number' && Number.isFinite(pageX) ? pageX : undefined;
        return false;
      },
      onMoveShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: (evt, gestureState) => {
        if (!enabledRef.current) return false;
        if (
          typeof gestureState.numberActiveTouches === 'number' &&
          gestureState.numberActiveTouches !== 1
        ) {
          return false;
        }
        const startX = resolveTouchStartX(evt, gestureState, touchStartXRef.current);
        return shouldStartSwipeReply(gestureState.dx, gestureState.dy, startX);
      },
      onPanResponderGrant: () => {
        isDraggingRef.current = true;
      },
      onPanResponderMove: (_evt, gestureState) => {
        if (!enabledRef.current) return;
        isDraggingRef.current = true;
        const offset = computeSwipeOffset(gestureState.dx);
        translateX.setValue(offset);
        const crossed = offset >= SWIPE_REPLY_THRESHOLD;
        if (crossed !== reachedThresholdRef.current) {
          reachedThresholdRef.current = crossed;
          setThresholdReached(crossed);
        }
      },
      onPanResponderRelease: (_evt, gestureState) => {
        const shouldTrigger =
          enabledRef.current && computeSwipeOffset(gestureState.dx) >= SWIPE_REPLY_THRESHOLD;
        resetPosition();
        if (shouldTrigger) {
          onReplyRef.current();
        }
      },
      onPanResponderTerminate: () => {
        resetPosition();
      },
      onPanResponderTerminationRequest: () => !isDraggingRef.current,
    });
  }, [translateX]);

  const indicatorOpacity = translateX.interpolate({
    inputRange: [0, SWIPE_START_MIN_DX, SWIPE_REPLY_THRESHOLD],
    outputRange: [0, 0.35, 1],
    extrapolate: 'clamp',
  });
  const indicatorScale = translateX.interpolate({
    inputRange: [0, SWIPE_REPLY_THRESHOLD, SWIPE_REPLY_MAX_DRAG],
    outputRange: [0.6, 1, 1.15],
    extrapolate: 'clamp',
  });
  const indicatorTranslateX = translateX.interpolate({
    inputRange: [0, SWIPE_REPLY_THRESHOLD, SWIPE_REPLY_MAX_DRAG],
    outputRange: [-10, 4, 12],
    extrapolate: 'clamp',
  });

  const webRowStyle = Platform?.OS === 'web' ? ({ userSelect: 'none' } as ViewStyle) : undefined;

  return (
    <View testID={testID} style={[styles.row, highlighted && styles.highlightedRow, webRowStyle]}>
      <Animated.View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        style={[
          styles.indicator,
          thresholdReached && styles.indicatorActive,
          {
            opacity: indicatorOpacity,
            transform: reducedMotion
              ? [{ translateX: indicatorTranslateX }]
              : [{ translateX: indicatorTranslateX }, { scale: indicatorScale }],
          },
        ]}
      >
        <Ionicons
          name="arrow-undo-outline"
          size={18}
          color={thresholdReached ? LucidColors.onAction : LucidColors.primary}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        />
      </Animated.View>
      <Animated.View
        {...panResponder.panHandlers}
        style={[styles.content, { transform: [{ translateX }] }]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  row: {
    position: 'relative',
    justifyContent: 'center',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  highlightedRow: {
    backgroundColor: LucidColors.messageHighlight,
    borderColor: LucidColors.messageHighlightBorder,
  },
  indicator: {
    position: 'absolute',
    left: 4,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LucidColors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: LucidColors.outlineVariant,
  },
  indicatorActive: {
    backgroundColor: LucidColors.primaryDim,
    borderColor: LucidColors.primary,
  },
  content: {
    width: '100%',
  },
}));
