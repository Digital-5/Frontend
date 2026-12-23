import { Text, View } from 'react-native';
import ActionButton from '../components/ActionButton';
import { InviteForm, InviteScreen, useInviteAction, useInviteStyles } from './InviteEntry';

type ActivationViewProps = {
  username: string;
  error?: string;
  onRequestEdit?: () => void;
  onUnmount?: () => void;
  onSubmit: (_inviteCode: string) => Promise<void>;
  onContinue?: () => void;
  onRefresh: () => Promise<void>;
  onOpenSettings: () => void;
};

export default function ActivationView({
  username, error, onRequestEdit, onUnmount, onSubmit, onContinue, onRefresh, onOpenSettings,
}: ActivationViewProps) {
  const styles = useInviteStyles();
  const action = useInviteAction();

  return (
    <InviteScreen
      title="Activate your account"
      onOpenSettings={onOpenSettings}
      error={error}
      action={action}
    >
      <View style={styles.panel}>
        <Text style={styles.label}>Signed in as @{username}</Text>
        <Text style={styles.body}>Your existing chats and identity stay intact.</Text>
      </View>
      <InviteForm isSignup={false} action={action} onSubmit={onSubmit} onRequestEdit={onRequestEdit} onUnmount={onUnmount} />
      <ActionButton
        variant="secondary"
        label="Check again"
        icon="refresh"
        busy={action.current === 'refresh'}
        disabled={action.isBusy}
        onPress={() => void action.run('refresh', onRefresh)}
      />
      {onContinue && (
        <ActionButton variant="link" label="Continue" disabled={action.isBusy} onPress={() => action.navigate(onContinue)} />
      )}
    </InviteScreen>
  );
}
