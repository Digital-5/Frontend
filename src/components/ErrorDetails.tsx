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

export const errorSummary = (details: string): string =>
  details.split('\n').find((line) => line.trim())?.trim() ?? details;

export default function ErrorDetails({ details, source = 'app', label, onError }: Props) {
  const styles = useStyles();
  const colors = palettes[useTheme()];
  const [expandedState, setExpandedState] = useState(false);
  const [prevDetails, setPrevDetails] = useState(details);
  if (prevDetails !== details) {
    setPrevDetails(details);
    setExpandedState(false);
  }
  const expanded = prevDetails === details && expandedState;
  const summary = errorSummary(details);
  const canExpand = details.trim() !== summary.trim();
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
          <Text numberOfLines={2} selectable={false} style={styles.error}>{summary}</Text>
        </View>
        <Ionicons
          name="share-outline"
          size={16}
          color={colors.errorText}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        />
      </TouchableOpacity>
      {expanded && canExpand && (
        <Text selectable={false} style={styles.error}>{details}</Text>
      )}
      {canExpand && (
        <TouchableOpacity
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${expanded ? 'Collapse' : 'Expand'} ${cardLabel}`}
          accessibilityState={{ expanded }}
          aria-expanded={expanded}
          onPress={() => setExpandedState((value) => !value)}
          style={styles.toggle}
        >
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={colors.primary}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
          />
          <Text style={styles.link}>{expanded ? 'Collapse' : 'Expand'}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const useStyles = themedStyles((LucidColors) => StyleSheet.create({
  block: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 44,
    paddingVertical: 10,
    marginTop: 2,
  },
  blockText: { flex: 1 },
  error: { fontSize: 13, fontFamily: LucidFonts.interRegular, color: LucidColors.errorText },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 44,
    alignSelf: 'flex-start',
  },
  link: { color: LucidColors.primary, fontFamily: LucidFonts.interMedium, fontSize: 13 },
}));
