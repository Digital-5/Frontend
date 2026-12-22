import { useState } from 'react';
import { Share, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palettes } from '../theme/lucidColors';
import { themedStyles, useTheme } from '../theme/useTheme';
import LucidFonts from '../theme/lucidFonts';

type Props = {
  details: string;
  source?: 'app' | 'server' | 'crash';
  onError?: (operation: string, error: unknown) => void;
};

// Each diagnostics card represents one failure, not a history of events.
const shareCounts = { app: 'App error: 1', server: 'Server check error: 1', crash: 'Uncaught error: 1' };

export const errorSummary = (details: string): string =>
  details.split('\n').find((line) => line.trim())?.trim() ?? details;

export default function ErrorDetails({ details, source = 'app', onError }: Props) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const [expanded, setExpanded] = useState(false);

  const share = () => {
    Share.share({ message: shareCounts[source] }).catch((e: unknown) => onError?.('Share error details', e));
  };

  return (
    <View>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Error: ${errorSummary(details)}`}
        accessibilityHint="Shares only the error category and count"
        onPress={share}
        style={styles.block}
      >
        <View style={styles.blockText}>
          {expanded ? (
            <Text style={styles.error}>{details}</Text>
          ) : (
            <Text numberOfLines={2} style={styles.error}>{errorSummary(details)}</Text>
          )}
        </View>
        <Ionicons name="share-outline" size={16} color={colors.errorText} />
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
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
