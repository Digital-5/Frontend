import * as RN from 'react-native';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { palettes } from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { useTheme } from '../theme/useTheme';

type Props = {
  /** Fingerprint as space-separated groups of hex digits (12 groups of 5). */
  value?: string;
  /** Optional owner heading (e.g. "Your safety number" or "Alice’s safety number"). */
  label?: string;
};

const DEFAULT_DIMENSIONS = { width: 390, height: 844, scale: 2, fontScale: 1 };
const useFallbackDimensions = () => DEFAULT_DIMENSIONS;

function useWindowMetrics() {
  const useDimensions = RN.useWindowDimensions ?? useFallbackDimensions;
  return useDimensions();
}

const MAX_CARD_WIDTH = 440;

function getResponsiveLayout(width: number, fontScale: number) {
  const effectiveWidth = Math.min(width, MAX_CARD_WIDTH) / Math.max(1, fontScale);
  if (effectiveWidth < 280) {
    return { fontSize: 13, letterSpacing: 0.4, lineHeight: 20, groupsPerRow: 2 };
  }
  if (effectiveWidth < 360) {
    return { fontSize: 14, letterSpacing: 0.5, lineHeight: 20, groupsPerRow: 4 };
  }
  return { fontSize: 16, letterSpacing: 1, lineHeight: 22, groupsPerRow: 4 };
}

function formatSpokenGroups(groups: string[]): string {
  return groups.map((group) => group.split('').join(' ')).join(', ');
}

/**
 * A safety number laid out as rows of 5-character hex groups so two screens can
 * be compared group by group without clipping on narrow or large-text displays.
 */
export default function SafetyNumber({ value, label }: Props) {
  const colors = palettes[useTheme()];
  const { width, fontScale = 1 } = useWindowMetrics();
  const groups = value?.split(' ').filter(Boolean) ?? [];

  if (groups.length === 0) {
    const fallback = (
      <Text style={[styles.missing, { color: colors.onSurfaceVariant }]}>
        Not known yet. It appears after you exchange a message.
      </Text>
    );
    if (!label) return fallback;
    return (
      <View
        style={[
          styles.card,
          { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
        ]}
      >
        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>{label}</Text>
        {fallback}
      </View>
    );
  }

  const { fontSize, letterSpacing, lineHeight, groupsPerRow } = getResponsiveLayout(width, fontScale);
  const rows: string[][] = [];
  for (let i = 0; i < groups.length; i += groupsPerRow) {
    rows.push(groups.slice(i, i + groupsPerRow));
  }

  const accessibilityLabel = label
    ? `${label}: ${formatSpokenGroups(groups)}`
    : `Safety number ${groups.join(', ')}`;

  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.card,
        { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant },
      ]}
    >
      {label ? (
        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>{label}</Text>
      ) : null}
      <View style={styles.grid}>
        {rows.map((row, i) => (
          <View key={i} style={styles.row}>
            {row.map((group, j) => (
              <Text
                key={j}
                selectable
                style={[styles.group, { color: colors.primary, fontSize, letterSpacing, lineHeight }]}
              >
                {group}
              </Text>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  label: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: LucidFonts.interSemiBold,
    letterSpacing: 0.4,
  },
  grid: {
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-evenly',
    gap: 6,
  },
  group: {
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  missing: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: LucidFonts.interRegular,
    textAlign: 'center',
    paddingVertical: 8,
  },
});
