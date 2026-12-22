import { createContext, useContext, type ReactNode } from 'react';
import { Modal, type ModalProps, StyleSheet, View } from 'react-native';
import { themedStyles } from '../theme/useTheme';

const Covered = createContext(false);

export function PrivacyCover() {
  const styles = useStyles();
  return <View testID="privacy-cover" accessibilityViewIsModal style={styles.cover} />;
}

export function ScreenPrivacy({ covered, children }: { covered: boolean; children: ReactNode }) {
  return (
    <Covered.Provider value={covered}>
      {children}
      {covered && <PrivacyCover />}
    </Covered.Provider>
  );
}

// Native modals sit above the React root, so each needs its own opaque cover.
export function PrivacyModal({ children, ...props }: ModalProps) {
  const covered = useContext(Covered);
  return (
    <Modal {...props}>
      {children}
      {covered && <PrivacyCover />}
    </Modal>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  cover: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.privacyCover, zIndex: 1 },
}));
