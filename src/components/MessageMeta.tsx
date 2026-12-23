import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles } from '../theme/useTheme';
import { formatMessageTime, type SendStatus } from '../views/messageMeta';

type MessageMetaProps = {
  timestamp: number;
  status?: SendStatus;
  color: string;
  style?: StyleProp<ViewStyle>;
};

/** Time and send-status icon shown inside text and photo bubbles. */
export function MessageMeta({ timestamp, status, color, style }: MessageMetaProps) {
  const styles = useStyles();
  const iconName = status === 'sending' ? 'time-outline'
    : status === 'delivered' ? 'checkmark-done'
    : status === 'sent' ? 'checkmark'
    : undefined;
  return (
    <View style={[styles.meta, style]}>
      <Text style={[styles.time, { color }]}>{formatMessageTime(timestamp)}</Text>
      {status === 'failed' ? (
        <View
          style={styles.failedIcon}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        >
          <Ionicons
            name="alert-circle"
            size={14}
            color={styles.failedGlyph.color}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            aria-hidden
          />
        </View>
      ) : iconName ? (
        <Ionicons
          name={iconName}
          size={14}
          color={color}
          style={styles.statusIcon}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
        />
      ) : null}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  // Margins instead of gap: Yoga leaves gaps out of a content-sized bubble's width.
  meta: { minHeight: 21, flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  time: { fontSize: 11, fontVariant: ['tabular-nums'] },
  statusIcon: { marginLeft: 3 },
  failedIcon: { marginLeft: 3, borderRadius: 7, backgroundColor: colors.onAction },
  // This glyph sits on a white chip in both themes, not on the themed surface.
  failedGlyph: { color: colors.errorContainer },
}));
