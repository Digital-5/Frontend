import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text } from 'react-native';
import type { ChatMessage } from '../service/Messenger';
import { themedStyles } from '../theme/useTheme';
import { DeliveryDeniedError, DELIVERY_DENIED_HINT } from '../service/DeliveryDenied';
import { canRetry, failureHint, messageAccessibilityLabel, sendStatus } from '../views/messageMeta';
import { MessageMeta } from './MessageMeta';

type PhotoBubbleProps = {
  message: ChatMessage;
  peer: string;
  onLoad: (_peer: string, _id: string) => Promise<string | null>;
  onRetry: (_peer: string, _id: string) => Promise<unknown>;
  onOpen?: (_photo: { base64: string; label: string; timestamp: number }) => void;
  onLongPress?: () => void;
  verboseStatus?: boolean;
};

export function PhotoBubble({ message, peer, onLoad, onRetry, onOpen, onLongPress, verboseStatus = false }: PhotoBubbleProps) {
  const { id, isSent } = message;
  const state = message.photo?.state;
  const styles = useStyles();
  const textStyle = isSent ? styles.sentText : styles.receivedText;
  const [rawBase64, setRawBase64] = useState<string | null>(null);
  const uri = rawBase64 ? `data:image/jpeg;base64,${rawBase64}` : null;
  const retrying = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let active = true;
    onLoad(peer, id).then(data => {
      if (active) setRawBase64(data ?? null);
    }).catch(() => { if (active) setRawBase64(null); });
    return () => { active = false; };
  }, [id, peer, state, onLoad]);

  const status = sendStatus(message);
  const retryable = canRetry(message);
  const canOpen = !retryable && Boolean(rawBase64 && onOpen);
  const hint = failureHint(message);
  // Lock immediately, including two taps before the pending state renders.
  const retry = async () => {
    if (retrying.current) return;
    retrying.current = true;
    try {
      await onRetry(peer, id);
    } catch (error) {
      if (mounted.current) {
        const text = error instanceof DeliveryDeniedError ? DELIVERY_DENIED_HINT : 'Could not retry this photo. Try again or choose another photo.';
        if (Platform.OS === 'web') window.alert(text);
        else Alert.alert('Photo', text);
      }
    } finally {
      retrying.current = false;
    }
  };
  const label = isSent ? 'Sent photo' : 'Received photo';
  const handlePress = () => {
    if (retryable) {
      void retry();
    } else if (rawBase64 && onOpen) {
      onOpen({ base64: rawBase64, label, timestamp: message.timestamp });
    }
  };
  // Without an image there is nothing else to see, so say why.
  const placeholder = isSent
    ? (state === 'delivered' ? 'Photo unavailable' : 'Photo')
    : (state === 'waiting' ? 'Waiting for photo' : 'Photo unavailable');
  const verboseCaption = verboseStatus && isSent
    ? state === 'uploading' ? 'Uploading'
      : state === 'queued' || state === 'waiting' ? 'Queued'
      : state === 'delivered' ? 'Saved on recipient’s device'
      : undefined
    : undefined;
  return (
    <Pressable disabled={!retryable && !canOpen && !onLongPress} onPress={retryable || canOpen ? handlePress : undefined} onLongPress={onLongPress} accessible
      accessibilityRole={retryable || canOpen ? 'button' : undefined}
      accessibilityLabel={messageAccessibilityLabel(message)}
      accessibilityHint={state === 'permissionRequired' ? DELIVERY_DENIED_HINT :
        retryable ? 'Double tap to retry sending' : canOpen ? 'Double tap to view photo' : undefined}
      style={[styles.bubble, isSent ? styles.sent : styles.received,
        status === 'failed' && styles.failed, status === 'sending' && styles.pending]}>
      {uri ? <Image accessible accessibilityLabel={label}
        style={styles.image} source={{ uri }} resizeMode="contain" onError={() => setRawBase64(null)} />
        : <Text style={textStyle} accessibilityLiveRegion="polite">{placeholder}</Text>}
      {state === 'permissionRequired' && <Text style={textStyle}>{DELIVERY_DENIED_HINT}</Text>}
      {hint ? <Text style={textStyle} accessibilityLiveRegion="polite">{hint}</Text> : null}
      {verboseCaption ? <Text style={[styles.statusCaption, textStyle]}>{verboseCaption}</Text> : null}
      <MessageMeta timestamp={message.timestamp} status={status} color={textStyle.color}
        style={isSent ? styles.sentMeta : styles.receivedMeta} />
    </Pressable>
  );
}

const useStyles = themedStyles(colors => StyleSheet.create({
  bubble: { gap: 4, borderRadius: 16, padding: 10, marginVertical: 4, maxWidth: '80%' },
  sent: { alignSelf: 'flex-end', backgroundColor: colors.sentBubble },
  received: { alignSelf: 'flex-start', backgroundColor: colors.receivedBubble },
  failed: { backgroundColor: colors.outline },
  pending: { backgroundColor: colors.pendingSentBubble },
  image: { width: 196, height: 148, maxWidth: '100%', borderRadius: 8 },
  sentText: { color: colors.onAction },
  receivedText: { color: colors.onReceivedBubble },
  statusCaption: { fontSize: 11 },
  sentMeta: { alignSelf: 'flex-end' },
  receivedMeta: { alignSelf: 'flex-start' },
}));
