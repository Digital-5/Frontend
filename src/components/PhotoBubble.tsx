import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import type { ChatMessage } from '../service/Messenger';
import { themedStyles } from '../theme/useTheme';
import { DELIVERY_DENIED_HINT } from '../service/DeliveryDenied';
import { PhotoAction } from './PhotoAction';

const statusText = {
  uploading: 'Uploading', queued: 'Sent to server', expired: 'Delivery unconfirmed',
  cancelled: 'Transfer stopped', failed: 'Not sent', waiting: 'Waiting for photo',
  permissionRequired: `Delivery not allowed. ${DELIVERY_DENIED_HINT}`,
};

type PhotoBubbleProps = {
  id: string;
  peer: string;
  isSent: boolean;
  state: NonNullable<ChatMessage['photo']>['state'];
  onLoad: (_peer: string, _id: string) => Promise<string | null>;
  onRetry: (_peer: string, _id: string) => Promise<unknown>;
};

export function PhotoBubble({ id, peer, isSent, state, onLoad, onRetry }: PhotoBubbleProps) {
  const styles = useStyles();
  const textStyle = isSent ? styles.sentText : styles.receivedText;
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    onLoad(peer, id).then(data => {
      if (active) setUri(data ? `data:image/jpeg;base64,${data}` : null);
    }).catch(() => { if (active) setUri(null); });
    return () => { active = false; };
  }, [id, peer, state, onLoad]);
  const retryable = isSent && (state === 'failed' || state === 'expired' || state === 'permissionRequired');
  return (
    <View style={[styles.bubble, isSent ? styles.sent : styles.received]}>
      {uri ? <Image accessible accessibilityLabel={isSent ? 'Sent photo' : 'Received photo'}
        style={styles.image} source={{ uri }} resizeMode="contain" onError={() => setUri(null)} />
        : <Text style={textStyle}>{state === 'delivered' ? 'Photo unavailable' : 'Photo'}</Text>}
      <Text style={textStyle} accessibilityLiveRegion="polite">
        {state === 'delivered' ? (isSent ? 'Saved on recipient’s device' : 'Saved on this device')
          : state === 'failed' && !isSent ? 'Photo unavailable' : statusText[state]}
      </Text>
      {retryable && <PhotoAction label="Retry sending photo" busyColor={styles.sentText.color} onPress={() => onRetry(peer, id)}
        onError={() => 'Could not retry this photo. Try again or choose another photo.'}>
        <Text style={styles.retry}>Retry sending</Text>
      </PhotoAction>}
    </View>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  bubble: { gap: 4, borderRadius: 16, padding: 10, marginVertical: 4, maxWidth: '80%' },
  sent: { alignSelf: 'flex-end', backgroundColor: colors.sentBubble },
  received: { alignSelf: 'flex-start', backgroundColor: colors.receivedBubble },
  image: { width: 196, height: 148, maxWidth: '100%', borderRadius: 8 },
  sentText: { color: colors.onAction },
  receivedText: { color: colors.onReceivedBubble },
  retry: { color: colors.onAction, textDecorationLine: 'underline' },
}));