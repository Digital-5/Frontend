import { useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { palettes } from '../theme/lucidColors';
import { useReducedMotion } from '../theme/reducedMotion';
import { useTheme } from '../theme/useTheme';

const LOADING_INDICATOR_DELAY_MS = 200;

function LoadingViewBody({ reducedMotion }: { reducedMotion: boolean }) {
  const colors = palettes[useTheme()];
  const [showProgress, setShowProgress] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowProgress(true), LOADING_INDICATOR_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={[styles.container, { backgroundColor: colors.surface }]}>
      {showProgress && (
        reducedMotion ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading"
            style={styles.staticProgress}
          >
            <View
              accessible={false}
              aria-hidden
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.staticDot, { backgroundColor: colors.primary }]}
            />
            <Text style={[styles.staticLabel, { color: colors.onSurfaceVariant }]}>Loading…</Text>
          </View>
        ) : (
          <ActivityIndicator
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading"
            color={colors.primary}
          />
        )
      )}
    </View>
  );
}

function LoadingViewWithReducedMotion() {
  const reducedMotion = useReducedMotion();
  return <LoadingViewBody reducedMotion={reducedMotion} />;
}

export default function LoadingView() {
  if (!AccessibilityInfo) return <LoadingViewBody reducedMotion={false} />;
  return <LoadingViewWithReducedMotion />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  staticProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  staticDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  staticLabel: {
    fontSize: 14,
  },
});
