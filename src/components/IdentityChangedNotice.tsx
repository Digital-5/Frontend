import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';
import SafetyNumber from './SafetyNumber';

type Props = {
  name: string;
  /** The contact's new safety number: groups of hex digits separated by spaces. */
  fingerprint?: string;
  timestamp: number;
};

const formatDate = (timestamp: number) =>
  new Date(timestamp).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const DECORATIVE_ICON_PROPS = {
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants' as const,
  'aria-hidden': true,
} as const;

/**
 * Shown in a chat when the contact’s identity key changed.
 * Tapping its header reveals the new safety number so it can be compared in person.
 */
export default function IdentityChangedNotice({ name, fingerprint, timestamp }: Props) {
  const LucidColors = palettes[useTheme()];
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const toggle = () => setExpanded((value) => !value);

  return (
    <View style={styles.wrapper}>
      <LinearGradient
        colors={[LucidColors.primaryDim, LucidColors.secondary, LucidColors.tertiaryDim]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.border}
      >
        <View style={styles.card}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}’s security code changed. ${expanded ? 'Hide' : 'Show'} safety number.`}
            accessibilityState={{ expanded }}
            aria-expanded={expanded}
            onPress={toggle}
            style={({ pressed }) => [styles.headerButton, pressed && styles.headerPressed]}
          >
            <View style={styles.header}>
              <View style={styles.iconWrap} {...DECORATIVE_ICON_PROPS}>
                <LinearGradient
                  colors={[LucidColors.actionGradientStart, LucidColors.primaryDim]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.icon}
                >
                  <Ionicons
                    name="phone-portrait-outline"
                    size={16}
                    color={LucidColors.onAction}
                    {...DECORATIVE_ICON_PROPS}
                  />
                  <View style={styles.badge} {...DECORATIVE_ICON_PROPS}>
                    <Ionicons
                      name="sync"
                      size={9}
                      color={LucidColors.onTertiaryFixed}
                      {...DECORATIVE_ICON_PROPS}
                    />
                  </View>
                </LinearGradient>
              </View>
              <View style={styles.texts}>
                <Text style={styles.title}>{name}’s security code changed</Text>
                <Text style={styles.subtitle}>
                  Safety number changed · {formatDate(timestamp)}
                </Text>
              </View>
              <Ionicons
                name={expanded ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={LucidColors.onSurfaceVariant}
                {...DECORATIVE_ICON_PROPS}
              />
            </View>
          </Pressable>

          {expanded && (
            <View style={styles.details}>
              <Text style={styles.explainer}>
                This was the contact code at the time of the change. Use Compare security codes to check the current identity.
              </Text>
              {fingerprint ? <SafetyNumber value={fingerprint} /> : (
                <Text style={styles.explainer}>The new safety number is not available yet.</Text>
              )}
              <View style={styles.footer}>
                <Ionicons
                  name="lock-closed"
                  size={11}
                  color={LucidColors.tertiaryText}
                  {...DECORATIVE_ICON_PROPS}
                />
                <Text style={styles.footerText}>Viewing this number does not verify the contact</Text>
              </View>
            </View>
          )}
        </View>
      </LinearGradient>
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  wrapper: {
    alignSelf: 'center',
    width: '92%',
    marginVertical: 14,
    shadowColor: LucidColors.primaryDim,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 6,
  },
  border: { borderRadius: 20, padding: 1.5 },
  card: {
    borderRadius: 18.5,
    overflow: 'hidden',
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  headerButton: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 44,
  },
  headerPressed: { backgroundColor: LucidColors.surfaceContainer },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconWrap: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: LucidColors.tertiary,
    borderWidth: 2,
    borderColor: LucidColors.surfaceContainerLow,
  },
  texts: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontFamily: LucidFonts.manropeBold, color: LucidColors.onSurface },
  subtitle: { fontSize: 12, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant },
  details: { paddingHorizontal: 14, paddingBottom: 12, gap: 10 },
  explainer: { fontSize: 13, lineHeight: 18, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  footerText: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.tertiaryText },
}));
