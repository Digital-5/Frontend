import { Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type QRCodeType from 'react-native-qrcode-svg';
import { palettes } from '../theme/lucidColors';
import LucidFonts from '../theme/lucidFonts';
import { useTheme } from '../theme/useTheme';

function getQrCodeComponent(): typeof QRCodeType {
  const mod = require('react-native-qrcode-svg') as
    | typeof QRCodeType
    | { default?: typeof QRCodeType };
  return (typeof mod === 'function' || typeof mod === 'string' ? mod : mod.default) as typeof QRCodeType;
}

export type SafetyNumberProps = {
  /** Symmetric 60-digit decimal safety number (12 space-separated 5-digit groups). */
  value?: string;
  /** Optional privacy-preserving QR URI ("D5:sn:1:...") rendered above the 4x3 grid. */
  qrValue?: string;
  /** Optional heading (e.g. "Safety number with Alice"). */
  label?: string;
  /** Optional accessibility label override for the QR code image. */
  qrAccessibilityLabel?: string;
  /** Visual framing: 'card' (bordered standalone card) or 'embedded' (calm borderless tonal surface). */
  variant?: 'card' | 'embedded';
};

const DEFAULT_DIMENSIONS = { width: 390, height: 844, scale: 2, fontScale: 1 };
const useFallbackDimensions = () => DEFAULT_DIMENSIONS;

function useWindowMetrics() {
  const useDimensions = typeof useWindowDimensions === 'function' ? useWindowDimensions : useFallbackDimensions;
  return useDimensions();
}

const MAX_CARD_WIDTH = 440;
/** Fixed 4 rows x 3 columns geometry across iOS, Android, and all viewport/font sizes. */
export const SAFETY_NUMBER_COLUMNS = 3;
const QR_MAX_TILE_SIZE = 200;
const QR_MIN_TILE_SIZE = 120;
const QR_BORDER_RADIUS = 16;

function getGridMetrics(width: number, fontScale: number) {
  const safeScale = Math.max(1, fontScale);
  const effectiveWidth = Math.min(width, MAX_CARD_WIDTH) / safeScale;
  if (effectiveWidth < 260) {
    return { fontSize: 13, letterSpacing: 0.3, lineHeight: 18, columnGap: 10, rowGap: 10 };
  }
  if (effectiveWidth < 340) {
    return { fontSize: 16, letterSpacing: 0.6, lineHeight: 22, columnGap: 14, rowGap: 12 };
  }
  return { fontSize: 18, letterSpacing: 1, lineHeight: 24, columnGap: 18, rowGap: 12 };
}

function getQrMetrics(width: number) {
  const available = Math.min(width, MAX_CARD_WIDTH) - 104;
  const tileSize = Math.min(QR_MAX_TILE_SIZE, Math.max(QR_MIN_TILE_SIZE, available));
  // Preserve at least 4 modules of pure white quiet zone around the QR matrix, including rounded corners.
  const quietZone = Math.ceil(tileSize / 6);
  const qrSize = Math.max(64, tileSize - 2 * quietZone);
  return { tileSize, quietZone, qrSize };
}

function formatSpokenGroups(groups: string[]): string {
  return groups.map((group) => group.split('').join(' ')).join(', ');
}

/**
 * Displays a single symmetric 60-digit (12x5) decimal safety number in a fixed
 * 4 rows x 3 columns monospace tabular-nums LTR grid, optionally paired with
 * its privacy-preserving bidirectional QR code.
 */
export default function SafetyNumber({
  value,
  qrValue,
  label,
  qrAccessibilityLabel,
  variant = 'card',
}: SafetyNumberProps) {
  const colors = palettes[useTheme()];
  const { width, fontScale = 1 } = useWindowMetrics();
  const groups = value?.split(/\s+/).filter(Boolean) ?? [];
  const containerStyle = variant === 'embedded'
    ? [styles.embedded, { backgroundColor: colors.surfaceContainer }]
    : [styles.card, { backgroundColor: colors.surfaceContainerHigh, borderColor: colors.outlineVariant }];

  if (groups.length === 0) {
    const fallback = (
      <Text style={[styles.missing, { color: colors.onSurfaceVariant }]}>
        Not known yet. Tap Verify safety number to load it or exchange a message.
      </Text>
    );
    if (!label) return fallback;
    return (
      <View testID="safety-number-card" style={containerStyle}>
        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>{label}</Text>
        {fallback}
      </View>
    );
  }

  const { fontSize, letterSpacing, lineHeight, columnGap, rowGap } = getGridMetrics(width, fontScale);
  const { quietZone, qrSize } = getQrMetrics(width);
  const rows: string[][] = [];
  for (let i = 0; i < groups.length; i += SAFETY_NUMBER_COLUMNS) {
    rows.push(groups.slice(i, i + SAFETY_NUMBER_COLUMNS));
  }

  const accessibilityLabel = label
    ? `${label}: ${formatSpokenGroups(groups)}`
    : `Safety number ${groups.join(', ')}`;

  const QRCode = qrValue ? getQrCodeComponent() : null;

  return (
    <View testID="safety-number-card" style={containerStyle}>
      {label ? (
        <Text style={[styles.label, { color: colors.onSurfaceVariant }]}>{label}</Text>
      ) : null}
      {qrValue && QRCode ? (
        <View
          testID="safety-number-qr"
          accessible
          accessibilityRole="image"
          accessibilityLabel={qrAccessibilityLabel ?? 'Safety number QR code'}
          style={[
            styles.qrWrapper,
            { backgroundColor: colors.qrBackground, padding: quietZone },
          ]}
        >
          <QRCode
            value={qrValue}
            size={qrSize}
            ecl="M"
            backgroundColor={colors.qrBackground}
            color={colors.qrForeground}
          />
        </View>
      ) : null}
      <View
        testID="safety-number-grid"
        accessible
        accessibilityLabel={accessibilityLabel}
        style={[styles.grid, { gap: rowGap }]}
      >
        {rows.map((row, i) => (
          <View key={i} testID={`safety-number-row-${i}`} style={[styles.row, { gap: columnGap }]}>
            {row.map((group, j) => (
              <Text
                key={j}
                selectable
                numberOfLines={1}
                maxFontSizeMultiplier={1.5}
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
    gap: 14,
    paddingVertical: 16,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  embedded: {
    gap: 16,
    paddingVertical: 18,
    paddingHorizontal: 14,
    borderRadius: 20,
  },
  label: {
    fontSize: 12,
    lineHeight: 16,
    fontFamily: LucidFonts.interSemiBold,
    letterSpacing: 0.4,
    textAlign: 'center',
  },
  qrWrapper: {
    alignSelf: 'center',
    borderRadius: QR_BORDER_RADIUS,
  },
  grid: {
    direction: 'ltr',
    alignSelf: 'stretch',
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    direction: 'ltr',
    justifyContent: 'center',
    alignItems: 'center',
  },
  group: {
    flexShrink: 0,
    writingDirection: 'ltr',
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    textAlign: 'center',
  },
  missing: {
    fontSize: 13,
    lineHeight: 18,
    fontFamily: LucidFonts.interRegular,
    textAlign: 'center',
    paddingVertical: 8,
  },
});
