import { Platform, StyleSheet, Text, View } from 'react-native';
import { themedStyles } from '../theme/useTheme';

type Props = {
  /** Fingerprint as space-separated groups of hex digits (12 groups of 5). */
  value?: string;
};

/**
 * A safety number laid out as 3 rows of 4 groups, the same layout as the
 * "moved to a new phone" notice, so two screens can be compared group by group.
 */
export default function SafetyNumber({ value }: Props) {
  const styles = useStyles();
  const groups = value?.split(' ').filter(Boolean) ?? [];
  if (groups.length === 0) {
    return <Text style={styles.missing}>Not known yet. It appears after you exchange a message.</Text>;
  }
  const rows = [];
  for (let i = 0; i < groups.length; i += 4) rows.push(groups.slice(i, i + 4));
  return (
    <View accessible accessibilityLabel={`Safety number ${groups.join(', ')}`} style={styles.grid}>
      {rows.map((row, i) => (
        <View key={i} style={styles.row}>
          {row.map((group, j) => <Text key={j} selectable style={styles.group}>{group}</Text>)}
        </View>
      ))}
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  grid: { gap: 8, paddingVertical: 14, borderRadius: 12, backgroundColor: LucidColors.surfaceContainerHighest },
  row: { flexDirection: 'row', justifyContent: 'space-evenly' },
  group: {
    fontSize: 17,
    letterSpacing: 1,
    color: LucidColors.primary,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  missing: { fontSize: 13, color: LucidColors.onSurfaceVariant, textAlign: 'center', paddingVertical: 8 },
}));
