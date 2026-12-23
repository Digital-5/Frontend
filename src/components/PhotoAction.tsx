import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, TouchableOpacity } from 'react-native';
import { DeliveryDeniedError } from '../service/DeliveryDenied';

type PhotoActionProps = {
  label: string;
  busyColor: string;
  disabled?: boolean;
  onPress: () => Promise<unknown>;
  onError: (_error: unknown) => string;
  children: ReactNode;
};

/** Lock immediately, including two taps before the disabled state renders. */
export function PhotoAction({ label, busyColor, disabled = false, onPress, onError, children }: PhotoActionProps) {
  const [isBusy, setBusy] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const press = async () => {
    if (disabled || locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await onPress();
    } catch (error) {
      if (mounted.current) {
        const message = error instanceof DeliveryDeniedError ? error.message : onError(error);
        if (Platform.OS === 'web') window.alert(message);
        else Alert.alert('Photo', message);
      }
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const isDisabled = disabled || isBusy;
  return (
    <TouchableOpacity accessible accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ busy: isBusy, disabled: isDisabled }} disabled={isDisabled} onPress={press}
      style={[styles.button, disabled && !isBusy && styles.disabled]}>
      {isBusy ? <ActivityIndicator color={busyColor} /> : children}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
});
