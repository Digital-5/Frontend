import { Children, type ReactNode, useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import type { IconName } from '../theme/icons';
import { useReducedMotion } from '../theme/reducedMotion';
import { useTheme } from '../theme/useTheme';
import Icon from './Icon';

type ActionButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'inline' | 'link' | 'danger';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  /** Keep the normal appearance when a related action temporarily disables this button. */
  deferBusyFeedback?: boolean;
  /** Tighter horizontal padding for side-by-side rows and compact modals so labels stay single-line. */
  compact?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityUserInputLabels?: string[];
};

// React Native Web also reports hover and focus in the Pressable style callback.
type PressState = { pressed: boolean; hovered?: boolean; focused?: boolean };

type NavigationCardProps = {
  label: string;
  description: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
};

export function NavigationCard({ label, description, icon, onPress, disabled = false }: NavigationCardProps) {
  const colors = palettes[useTheme()];
  const { width, fontScale = 1 } = useWindowDimensions();
  const compact = width < 360 * Math.max(1, fontScale);
  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={description}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => [
        styles.card, compact && styles.compactCard,
        { backgroundColor: pressed ? colors.surfaceContainerHigh : hovered ? colors.surfaceContainer : colors.surfaceContainerLow },
      ]}
    >
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
        style={!compact && [styles.badge, { backgroundColor: colors.surfaceContainerHighest }]}
      >
        <Icon name={icon} size={22} color={disabled ? colors.onSurfaceVariant : colors.primary} />
      </View>
      <View style={styles.cardText}>
        <Text style={[styles.cardLabel, { color: disabled ? colors.onSurfaceVariant : colors.onSurface }]}>{label}</Text>
        <Text style={[LucidTypeScale.bodyMd, { color: colors.onSurfaceVariant }]}>{description}</Text>
      </View>
      <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
        <Icon name="chevron-right" size={16} color={colors.onSurfaceVariant} />
      </View>
    </Pressable>
  );
}

export function ActionRow({ children, minActionWidth = 136 }: { children: ReactNode; minActionWidth?: number }) {
  const { fontScale = 1 } = useWindowDimensions();
  const actionStyle = [styles.action, { flexBasis: minActionWidth * Math.max(1, fontScale) }];
  return (
    <View style={styles.row}>
      {Children.map(children, child => child && <View style={actionStyle}>{child}</View>)}
    </View>
  );
}

const PROGRESS_DELAY_MS = 200;
const PROGRESS_SIZE = 20;

function useDelayedProgress(busy: boolean) {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!busy) {
      setElapsed(false);
      return;
    }
    const timer = setTimeout(() => setElapsed(true), PROGRESS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [busy]);
  // Never wait for cleanup or a minimum display time when the result arrives.
  return busy && elapsed;
}

function ReducedMotionProgress({ color, visible }: { color: string; visible: boolean }) {
  const reduceMotion = useReducedMotion();
  if (!visible) return null;
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      pointerEvents="none"
      style={styles.progress}
    >
      {reduceMotion ? <Icon name="clock" size={PROGRESS_SIZE - 2} color={color} /> : <ActivityIndicator color={color} size={PROGRESS_SIZE} />}
    </View>
  );
}

function Progress({ color, visible }: { color: string; visible: boolean }) {
  if (AccessibilityInfo) {
    return <ReducedMotionProgress color={color} visible={visible} />;
  }
  if (!visible) return null;
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      pointerEvents="none"
      style={styles.progress}
    >
      <ActivityIndicator color={color} size={PROGRESS_SIZE} />
    </View>
  );
}

export function DelayedProgress({ busy, color }: { busy: boolean; color: string }) {
  const visible = useDelayedProgress(busy);
  return busy ? <Progress color={color} visible={visible} /> : null;
}

export default function ActionButton({
  label, onPress, variant = 'primary', icon, busy = false, disabled = false, testID, accessibilityLabel, accessibilityHint,
  accessibilityUserInputLabels, deferBusyFeedback = false, compact = false,
}: ActionButtonProps) {
  const colors = palettes[useTheme()];
  const showProgress = useDelayedProgress(busy);
  const isDisabled = disabled || busy;
  const showDisabled = disabled && !busy && !deferBusyFeedback;
  const isPrimary = variant === 'primary' && !showDisabled;
  const buttonStyle = compact
    ? [styles.button, styles.compactButton, showProgress && styles.compactButtonProgress]
    : styles.button;

  // Some callers supply a different label while busy. Keep the last idle label
  // so its width and accessible name don't change during the operation.
  const [idleLabel, setIdleLabel] = useState(label);
  if (!busy && idleLabel !== label) setIdleLabel(label);
  const displayLabel = busy ? idleLabel : label;
  const color = showDisabled ? colors.onSurfaceVariant : {
    primary: colors.onAction, secondary: colors.onSurface, inline: colors.primary, link: colors.primary, danger: colors.errorText,
  }[variant];
  const userInputLabels = accessibilityUserInputLabels && Platform?.OS !== 'web'
    ? ({ accessibilityUserInputLabels } as object)
    : undefined;
  const buttonProps = {
    testID,
    accessible: true,
    accessibilityRole: 'button' as const,
    accessibilityLabel: accessibilityLabel ?? displayLabel,
    accessibilityHint,
    ...userInputLabels,
    'aria-busy': busy,
    accessibilityState: { disabled: isDisabled, busy },
    disabled: isDisabled,
    onPress: () => { if (!isDisabled) onPress(); },
  };
  const content = (
    <>
      {icon && (
        <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
          <Icon name={icon} size={18} color={color} />
        </View>
      )}
      <Text style={[styles.label, { color }]}>{displayLabel}</Text>
      {busy && <Progress color={color} visible={showProgress} />}
    </>
  );
  if (variant === 'inline') {
    return (
      <Pressable
        {...buttonProps}
        style={({ pressed, hovered, focused }: PressState) => [
          styles.inline,
          showProgress && styles.inlineProgress,
          !isDisabled && (pressed || hovered) && { backgroundColor: pressed ? colors.surfaceBright : colors.surfaceContainer },
          !isDisabled && focused && [styles.focused, { outlineColor: colors.primary }],
        ]}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <TouchableOpacity {...buttonProps} activeOpacity={0.85}>
      {isPrimary ? (
        <LinearGradient
          colors={[colors.actionGradientStart, colors.primaryDim]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={buttonStyle}
        >
          {content}
        </LinearGradient>
      ) : (
        <View style={[
          buttonStyle,
          (variant === 'primary' || variant === 'secondary') && { backgroundColor: colors.surfaceContainerHigh },
          variant === 'danger' && [styles.danger, { borderColor: showDisabled ? colors.outlineVariant : colors.error }],
        ]}>
          {content}
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  action: { flexGrow: 1, flexShrink: 1 },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 48, paddingVertical: 14, paddingHorizontal: 30, borderRadius: 14,
  },
  compactButton: { paddingHorizontal: 16 },
  compactButtonProgress: { paddingHorizontal: 30 },
  danger: { borderWidth: 1, paddingVertical: 13 },
  progress: {
    position: 'absolute', end: 6, top: 0, bottom: 0,
    width: PROGRESS_SIZE, alignItems: 'center', justifyContent: 'center',
  },
  inline: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 48, minWidth: 48, flexShrink: 1, paddingHorizontal: 12,
    borderTopEndRadius: 13, borderBottomEndRadius: 13,
  },
  inlineProgress: { paddingEnd: 30 },
  focused: { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: -3 },
  label: { flexShrink: 1, fontFamily: LucidFonts.interSemiBold, fontSize: 15, lineHeight: 20, textAlign: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: 16, gap: 12 },
  compactCard: { gap: 8 },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1, gap: 4 },
  cardLabel: { fontFamily: LucidFonts.interSemiBold, fontSize: 15, lineHeight: 20 },
});
