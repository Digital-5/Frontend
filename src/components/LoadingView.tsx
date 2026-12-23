import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { palettes } from '../theme/lucidColors';
import { useTheme } from '../theme/useTheme';

const LOADING_INDICATOR_DELAY_MS = 200;

export default function LoadingView() {
  const colors = palettes[useTheme()];
  const [showProgress, setShowProgress] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowProgress(true), LOADING_INDICATOR_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface, justifyContent: 'center' }}>
      {showProgress && (
        <ActivityIndicator accessible accessibilityRole="progressbar" accessibilityLabel="Loading" color={colors.primary} />
      )}
    </View>
  );
}
