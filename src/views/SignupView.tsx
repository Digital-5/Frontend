import { Platform, Text, View } from 'react-native';
import ActionButton, { NavigationCard } from '../components/ActionButton';
import {
  InviteForm, InviteScreen, useInviteAction, useInviteStyles, type SignupCredentials,
} from './InviteEntry';

type SignupViewProps = {
  onSubmit?: (_credentials: SignupCredentials) => void | Promise<void>;
  error?: string;
  onRequestEdit?: () => void;
  onUnmount?: () => void;
  onOpenSettings?: () => void;
  onMoveFromOldPhone?: () => void;
  pendingUsername?: string;
  onRetry?: () => Promise<void>;
};

export default function SignupView({
  onSubmit, error, onRequestEdit, onUnmount, onOpenSettings, onMoveFromOldPhone, pendingUsername, onRetry,
}: SignupViewProps) {
  const styles = useInviteStyles();
  const action = useInviteAction();
  const isPending = pendingUsername !== undefined;
  const isWebPreview = Platform.OS === 'web';

  return (
    <InviteScreen
      eyebrow="Get started"
      title={isPending ? 'Finish signup' : 'Sign Up'}
      onOpenSettings={onOpenSettings}
      settingsTestID="signup-settings"
      error={error}
      action={action}
    >
      {isPending ? (
        <>
          <View style={styles.panel}>
            <Text style={styles.label}>@{pendingUsername}</Text>
            <Text style={styles.body}>Retry to finish creating this account on this phone.</Text>
          </View>
          <ActionButton
            label="Retry signup"
            icon="refresh"
            disabled={isWebPreview || !onRetry || action.isBusy}
            busy={action.current === 'submit'}
            onPress={() => { if (!isWebPreview && onRetry) void action.run('submit', onRetry); }}
          />
        </>
      ) : (
        <>
          <InviteForm isSignup action={action} onSubmit={onSubmit} onRequestEdit={onRequestEdit} onUnmount={onUnmount} />
          {!isWebPreview && onMoveFromOldPhone && (
            <NavigationCard
              label="Move from my old phone"
              description="No invite needed."
              icon="phone"
              disabled={action.isBusy}
              onPress={() => action.navigate(onMoveFromOldPhone)}
            />
          )}
        </>
      )}
    </InviteScreen>
  );
}
