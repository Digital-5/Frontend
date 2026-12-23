import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { palettes } from '../theme/lucidColors';
import { LucidTypeScale } from '../theme/lucidFonts';
import { useTheme } from '../theme/useTheme';
import Icon from './Icon';

type ScreenHeaderProps = { title: string; onBack: () => void; disabled?: boolean };

export default function ScreenHeader({ title, onBack, disabled = false }: ScreenHeaderProps) {
  const { top } = useSafeAreaInsets();
  const colors = palettes[useTheme()];
  return (
    <View style={[styles.header, { paddingTop: top + 8 }]}>
      <TouchableOpacity
        accessible
        accessibilityLabel="Back"
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onBack}
        style={[styles.back, disabled && styles.disabled]}
        activeOpacity={0.7}
      >
        <View accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
          <Icon name="arrow-left" size={24} color={colors.onSurface} />
        </View>
      </TouchableOpacity>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.onSurface }]}>{title}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingBottom: 8, gap: 8 },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.4 },
  title: { ...LucidTypeScale.headlineSm, flexShrink: 1 },
});
