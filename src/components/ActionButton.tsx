import { Children, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { palettes } from '../theme/lucidColors';
import LucidFonts, { LucidTypeScale } from '../theme/lucidFonts';
import type { IconName } from '../theme/icons';
import { useTheme } from '../theme/useTheme';
import Icon from './Icon';

type ActionButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'inline' | 'link' | 'danger';
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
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
      <View aria-hidden style={!compact && [styles.badge, { backgroundColor: colors.surfaceContainerHighest }]}>
        <Icon name={icon} size={22} color={disabled ? colors.onSurfaceVariant : colors.primary} />
      </View>
      <View style={styles.cardText}>
        <Text style={[styles.cardLabel, { color: disabled ? colors.onSurfaceVariant : colors.onSurface }]}>{label}</Text>
        <Text style={[LucidTypeScale.bodyMd, { color: colors.onSurfaceVariant }]}>{description}</Text>
      </View>
      <View aria-hidden>
        <Icon name="chevron-right" size={16} color={colors.onSurfaceVariant} />
      </View>
    </Pressable>
  );
}

export function ActionRow({ children }: { children: ReactNode }) {
  const { fontScale = 1 } = useWindowDimensions();
  const actionStyle = [styles.action, { flexBasis: 136 * Math.max(1, fontScale) }];
  return (
    <View style={styles.row}>
      {Children.map(children, child => child && <View style={actionStyle}>{child}</View>)}
    </View>
  );
}

export default function ActionButton({
  label, onPress, variant = 'primary', icon, busy = false, disabled = false, testID, accessibilityLabel, accessibilityHint,
}: ActionButtonProps) {
  const colors = palettes[useTheme()];
  const isDisabled = disabled || busy;
  const isPrimary = variant === 'primary' && !isDisabled;
  const color = isDisabled ? colors.onSurfaceVariant : {
    primary: colors.onAction, secondary: colors.onSurface, inline: colors.primary, link: colors.primary, danger: colors.errorText,
  }[variant];
  const buttonProps = {
    testID,
    accessible: true,
    accessibilityRole: 'button' as const,
    accessibilityLabel: accessibilityLabel ?? label,
    accessibilityHint,
    'aria-busy': busy,
    accessibilityState: { disabled: isDisabled, busy },
    disabled: isDisabled,
    onPress,
  };
  const content = (
    <>
      {busy ? <ActivityIndicator color={color} /> : icon && <Icon name={icon} size={18} color={color} />}
      <Text style={[styles.label, { color }]}>{label}</Text>
    </>
  );
  if (variant === 'inline') {
    return (
      <Pressable
        {...buttonProps}
        style={({ pressed, hovered, focused }: PressState) => [
          styles.inline, !icon && styles.textOnly,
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
          style={styles.button}
        >
          {content}
        </LinearGradient>
      ) : (
        <View style={[styles.button, (variant === 'primary' || variant === 'secondary') &&
          { backgroundColor: colors.surfaceContainerHigh }]}>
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
    minHeight: 48, paddingVertical: 14, paddingHorizontal: 16, borderRadius: 14,
  },
  inline: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 48, minWidth: 48, flexShrink: 1, paddingHorizontal: 12,
    borderTopEndRadius: 13, borderBottomEndRadius: 13,
  },
  textOnly: { paddingHorizontal: 4 },
  focused: { outlineStyle: 'solid', outlineWidth: 2, outlineOffset: -3 },
  label: { flexShrink: 1, fontFamily: LucidFonts.interSemiBold, fontSize: 15, lineHeight: 20, textAlign: 'center' },
  card: { flexDirection: 'row', alignItems: 'center', padding: 16, borderRadius: 16, gap: 12 },
  compactCard: { gap: 8 },
  badge: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  cardText: { flex: 1, gap: 4 },
  cardLabel: { fontFamily: LucidFonts.interSemiBold, fontSize: 15, lineHeight: 20 },
});
