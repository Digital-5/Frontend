import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

// Shared subscription avoids react-native-web's AccessibilityInfo handler-key
// collision (handlers[fn.toString()]) when multiple components observe reduce motion.
let cachedReducedMotion = false;
let generation = 0;
let subscription: { remove?: () => void } | null = null;
const listeners = new Set<(enabled: boolean) => void>();

function notify(enabled: boolean) {
  generation += 1;
  cachedReducedMotion = enabled;
  listeners.forEach((listener) => listener(enabled));
}

function startObserving() {
  if (subscription) return;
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
    setReducedMotion(cachedReducedMotion);
    const requestGen = generation;
    void AccessibilityInfo?.isReduceMotionEnabled?.()
      ?.then((enabled) => {
        if (!active || requestGen !== generation) return;
        const next = Boolean(enabled);
        cachedReducedMotion = next;
        setReducedMotion(next);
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
