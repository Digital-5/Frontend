import { useState } from 'react';
import { Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

type Props = {
  details: string;
  source?: 'app' | 'server' | 'crash';
  label?: string;
  onError?: (operation: string, error: unknown) => void;
};

// Each diagnostics card represents one failure, not a history of events.
const shareCounts = { app: 'App error: 1', server: 'Server check error: 1', crash: 'Uncaught error: 1' };
const defaultLabels = { app: 'app error', server: 'server error', crash: 'crash report' };

export const errorSummary = (details: string): string => {
  const rawLines = details.split('\n').filter((line) => line.trim());
  if (rawLines.length === 0) return details;
  const firstLine = rawLines[0].trim();
  const secondRaw = rawLines[1];
  if (!secondRaw || /^\s+at\s/.test(secondRaw)) return firstLine;
  return `${firstLine} — ${secondRaw.trim()}`;
};

export default function ErrorDetails({ details, source = 'app', label, onError }: Props) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const [expanded, setExpanded] = useState(false);
  const summary = errorSummary(details);
  const cardLabel = label ?? defaultLabels[source];

  const share = () => {
    Share.share({ message: shareCounts[source] }).catch((e: unknown) => onError?.('Share error details', e));
  };

  return (
    <View>
      <TouchableOpacity
        accessible
        accessibilityRole="button"
        accessibilityLabel={`Error: ${summary}`}
        accessibilityHint="Shares only the error category and count"
        onPress={share}
        style={styles.block}
      >
        <View style={styles.blockText}>
          {expanded ? (
            <Text selectable style={styles.error}>{details}</Text>
          ) : (
            <Text numberOfLines={2} style={styles.error}>{summary}</Text>
          )}
        </View>
        <Ionicons name="share-outline" size={16} color={colors.errorText} />
      </TouchableOpacity>
      <TouchableOpacity
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? 'Collapse' : 'Expand'} ${cardLabel}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={styles.toggle}
      >
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={colors.primary} />
        <Text style={styles.link}>{expanded ? 'Collapse' : 'Expand'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  block: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 2 },
  blockText: { flex: 1 },
  error: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.errorText },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8, alignSelf: 'flex-start' },
  link: { color: LucidColors.primary, fontFamily: LucidFonts.interMedium, fontSize: 13 },
}));
