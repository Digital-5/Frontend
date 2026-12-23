import type { ThemeMode } from '../theme/lucidColors';

export type InputLimitTone = 'hidden' | 'muted' | 'warning' | 'error';

export type InputLimitState = {
  count: number;
  remaining: number;
  isOverLimit: boolean;
  tone: InputLimitTone;
  /** Visual counter copy ("15 left", "0 left", "-3", or "" when hidden). */
  counterText: string;
  /** Full-prose screen-reader label for the visible non-live counter. */
  counterAccessibilityLabel?: string;
};

/**
 * Contrast-safe amber warning colors verified >= 4.5:1 WCAG AA against
 * surfaceContainerLow (#131027 dark -> 10.52:1, #f2eefb light -> 5.60:1)
 * and surface (#0e0c20 dark -> 10.90:1, #faf8ff light -> 6.07:1).
 */
export const INPUT_WARNING_COLORS: Record<ThemeMode, string> = {
  dark: '#f5b942',
  light: '#8f4f00',
};

let cachedSegmenterCtor: unknown;
let cachedSegmenter: Intl.Segmenter | null = null;

/**
 * Counts user-perceived grapheme clusters via Intl.Segmenter when available,
 * falling back safely to Unicode code points ([...text].length) on runtimes
 * without Intl.Segmenter support.
 */
export function countGraphemes(text: string): number {
  if (!text) return 0;
  const SegmenterCtor = typeof Intl !== 'undefined' ? Intl.Segmenter : undefined;
  if (typeof SegmenterCtor === 'function') {
    try {
      if (cachedSegmenterCtor !== SegmenterCtor) {
        cachedSegmenter = new SegmenterCtor(undefined, { granularity: 'grapheme' });
        cachedSegmenterCtor = SegmenterCtor;
      }
      if (cachedSegmenter) {
        let count = 0;
        for (const _ of cachedSegmenter.segment(text)) {
          count += 1;
        }
        return count;
      }
    } catch {
      cachedSegmenterCtor = undefined;
      cachedSegmenter = null;
    }
  }
  return [...text].length;
}

/**
 * Computes progressive-disclosure counter state using trimmed grapheme length
 * (consistent with Messenger.updateProfile's trimmed PROFILE_LIMITS validation).
 */
export function getInputLimitState({
  value,
  limit,
  focused,
  showAtPercent,
  warnRemainingPercent = 10,
}: {
  value: string;
  limit: number;
  focused: boolean;
  showAtPercent: number;
  warnRemainingPercent?: number;
}): InputLimitState {
  const count = countGraphemes(value.trim());
  const remaining = limit - count;
  const isOverLimit = remaining < 0;
  const showThresholdCount = Math.ceil((limit * showAtPercent) / 100);
  const warnRemainingThreshold = Math.floor((limit * warnRemainingPercent) / 100);

  if (isOverLimit) {
    const over = Math.abs(remaining);
    return {
      count,
      remaining,
      isOverLimit: true,
      tone: 'error',
      counterText: `-${over}`,
      counterAccessibilityLabel: `${over} ${over === 1 ? 'character' : 'characters'} over the ${limit}-character limit`,
    };
  }

  if (!focused || count < showThresholdCount) {
    return {
      count,
      remaining,
      isOverLimit: false,
      tone: 'hidden',
      counterText: '',
    };
  }

  const tone: InputLimitTone = remaining <= warnRemainingThreshold ? 'warning' : 'muted';
  return {
    count,
    remaining,
    isOverLimit: false,
    tone,
    counterText: `${remaining} left`,
    counterAccessibilityLabel: `${remaining} ${remaining === 1 ? 'character' : 'characters'} remaining`,
  };
}
