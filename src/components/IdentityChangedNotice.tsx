import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, LayoutAnimation, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

type Props = {
  name: string;
  /** The contact's new safety number: groups of hex digits separated by spaces. */
  fingerprint?: string;
  timestamp: number;
};

const formatDate = (timestamp: number) =>
  new Date(timestamp).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Shown in a chat when the contact moved to a new phone, i.e. their identity key changed.
 * Tapping it reveals the new safety number so it can be compared in person.
 */
export default function IdentityChangedNotice({ name, fingerprint, timestamp }: Props) {
  const LucidColors = palettes[useTheme()];
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const appear = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(appear, { toValue: 1, friction: 7, tension: 60, useNativeDriver: true }).start();
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: true }),
    ]), { iterations: 3 });
    loop.start();
    return () => loop.stop();
  }, [appear, pulse]);

  const toggle = () => {
    if (Platform.OS !== 'web') LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((value) => !value);
  };

  const groups = fingerprint?.split(' ') ?? [];
  const rows = [groups.slice(0, 4), groups.slice(4, 8), groups.slice(8, 12)].filter((row) => row.length > 0);

  return (
    <Animated.View
      style={[styles.wrapper, {
        opacity: appear,
        transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] }) }],
      }]}
    >
      <LinearGradient
        colors={[LucidColors.primaryDim, LucidColors.secondary, LucidColors.tertiaryDim]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.border}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} moved to a new phone. Safety number changed. ${expanded ? 'Hide' : 'Show'} safety number.`}
          onPress={toggle}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        >
          <View style={styles.header}>
            <View style={styles.iconWrap}>
              <Animated.View
                pointerEvents="none"
                style={[styles.halo, {
                  opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
                  transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.9] }) }],
                }]}
              />
              <LinearGradient
                colors={[LucidColors.primary, LucidColors.primaryDim]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.icon}
              >
                <Ionicons name="phone-portrait-outline" size={16} color="#fff" />
                <View style={styles.badge}>
                  <Ionicons name="sync" size={9} color={LucidColors.onTertiaryFixed} />
                </View>
              </LinearGradient>
            </View>
            <View style={styles.texts}>
              <Text style={styles.title} numberOfLines={2}>{name} moved to a new phone</Text>
              <Text style={styles.subtitle}>
                Safety number changed · {formatDate(timestamp)}
              </Text>
            </View>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={LucidColors.onSurfaceVariant} />
          </View>

          {expanded && (
            <View style={styles.details}>
              <Text style={styles.explainer}>
                New messages are end-to-end encrypted with {name}'s new key. To be sure nobody is in between,
                compare this number with the one on their phone.
              </Text>
              {rows.length > 0 ? (
                <View style={styles.fingerprint}>
                  {rows.map((row, i) => (
                    <View key={i} style={styles.fingerprintRow}>
                      {row.map((group, j) => <Text key={j} style={styles.group}>{group}</Text>)}
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={styles.explainer}>The new safety number is not available yet.</Text>
              )}
              <View style={styles.footer}>
                <Ionicons name="lock-closed" size={11} color={LucidColors.tertiaryText} />
                <Text style={styles.footerText}>Older messages stay on the old phone</Text>
              </View>
            </View>
          )}
        </Pressable>
      </LinearGradient>
    </Animated.View>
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
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: LucidColors.surfaceContainerLow,
  },
  cardPressed: { backgroundColor: LucidColors.surfaceContainer },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconWrap: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  halo: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: LucidColors.primary,
  },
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
  details: { marginTop: 12, gap: 10 },
  explainer: { fontSize: 13, lineHeight: 18, fontFamily: LucidFonts.interRegular, color: LucidColors.onSurfaceVariant },
  fingerprint: {
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: LucidColors.surfaceContainerHighest,
  },
  fingerprintRow: { flexDirection: 'row', justifyContent: 'space-evenly' },
  group: {
    fontSize: 15,
    letterSpacing: 1,
    color: LucidColors.primary,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  footerText: { fontSize: 11, fontFamily: LucidFonts.interRegular, color: LucidColors.tertiaryText },
}));
