import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// Shared subscription avoids react-native-web's AccessibilityInfo handler-key
// collision (handlers[fn.toString()]) when multiple components observe reduce motion.
let cachedReducedMotion = false;
let initialized = false;
let subscription: { remove?: () => void } | null = null;
const listeners = new Set<(enabled: boolean) => void>();

function notify(enabled: boolean) {
  cachedReducedMotion = enabled;
  listeners.forEach((listener) => listener(enabled));
}

function startObserving() {
  if (subscription) return;
  if (!initialized) {
    initialized = true;
    void AccessibilityInfo?.isReduceMotionEnabled?.()
      ?.then((enabled) => {
        if (listeners.size > 0) notify(Boolean(enabled));
        else cachedReducedMotion = Boolean(enabled);
      })
      ?.catch(() => {});
  }
  const sub = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', notify);
  subscription = sub ?? null;
}

function stopObservingIfIdle() {
  if (listeners.size > 0) return;
  subscription?.remove?.();
  subscription = null;
}

export function useReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(cachedReducedMotion);

  useEffect(() => {
    let active = true;
    const onChange = (enabled: boolean) => {
      if (active) setReducedMotion(enabled);
    };
    listeners.add(onChange);
    startObserving();
    void AccessibilityInfo?.isReduceMotionEnabled?.()
      ?.then((enabled) => {
        cachedReducedMotion = Boolean(enabled);
        if (active) setReducedMotion(Boolean(enabled));
      })
      ?.catch(() => {});
    return () => {
      active = false;
      listeners.delete(onChange);
      stopObservingIfIdle();
    };
  }, []);

  return reducedMotion;
}
