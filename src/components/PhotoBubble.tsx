import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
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
  onOpen?: (_photo: { base64: string; label: string; timestamp: number; caption?: string }) => void;
  onLongPress?: () => void;
  verboseStatus?: boolean;
};

type PhotoLoadState =
  | { status: 'loading' }
  | { status: 'loaded'; key: string; base64: string }
  | { status: 'missing'; key: string; state: string | undefined };

export function PhotoBubble({ message, peer, onLoad, onRetry, onOpen, onLongPress, verboseStatus = false }: PhotoBubbleProps) {
  const { id, isSent } = message;
  const state = message.photo?.state;
  const itemKey = `${peer}:${id}`;
  const styles = useStyles();
  const textStyle = isSent ? styles.sentText : styles.receivedText;
  const [photoState, setPhotoState] = useState<PhotoLoadState>({ status: 'loading' });
  // Derive load status synchronously during render so waiting -> delivered or item reuse
  // never commits an intermediate "Photo unavailable" frame before useEffect runs.
  const effectiveLoadStatus = photoState.status === 'loaded' && photoState.key === itemKey
    ? 'loaded'
    : photoState.status === 'missing' && photoState.key === itemKey && photoState.state === state
      ? 'missing'
      : 'loading';
  const rawBase64 = effectiveLoadStatus === 'loaded' && photoState.status === 'loaded' ? photoState.base64 : null;
  const uri = rawBase64 ? `data:image/jpeg;base64,${rawBase64}` : null;
  const [isRetrying, setIsRetrying] = useState(false);
  const retryingRef = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let active = true;
    onLoad(peer, id).then(data => {
      if (active) {
        setPhotoState(
          data
            ? { status: 'loaded', key: itemKey, base64: data }
            : { status: 'missing', key: itemKey, state },
        );
      }
    }).catch(() => {
      if (active) setPhotoState({ status: 'missing', key: itemKey, state });
    });
    return () => { active = false; };
  }, [id, itemKey, peer, state, onLoad]);

  const effectiveMessage: ChatMessage = isRetrying && message.photo
    ? { ...message, photo: { ...message.photo, state: 'uploading' } }
    : message;
  const effectiveState = effectiveMessage.photo?.state;
  const status = sendStatus(effectiveMessage);
  const itemCanRetry = canRetry(message);
  const retryable = !isRetrying && itemCanRetry;
  const canOpen = !itemCanRetry && !isRetrying && Boolean(rawBase64 && onOpen);
  const hint = failureHint(effectiveMessage);
  // Lock immediately, including two taps before the pending state renders.
  const retry = async () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setIsRetrying(true);
    try {
      await onRetry(peer, id);
    } catch (error) {
      if (mounted.current) {
        const text = error instanceof DeliveryDeniedError ? DELIVERY_DENIED_HINT : 'Could not retry this photo. Try again or choose another photo.';
        if (Platform.OS === 'web') window.alert(text);
        else Alert.alert('Photo', text);
      }
    } finally {
      retryingRef.current = false;
      if (mounted.current) setIsRetrying(false);
    }
  };
  const label = isSent ? 'Sent photo' : 'Received photo';
  const caption = message.caption?.trim() || undefined;
  const handlePress = () => {
    if (retryable) {
      void retry();
    } else if (rawBase64 && onOpen) {
      onOpen({ base64: rawBase64, label, timestamp: message.timestamp, ...(caption ? { caption } : {}) });
    }
  };
  // Without an image there is nothing else to see, so say why (only after load resolves missing).
  const placeholder = effectiveLoadStatus === 'loading'
    ? (!isSent && effectiveState === 'waiting' ? 'Waiting for photo' : 'Photo')
    : isSent
      ? (effectiveState === 'delivered' ? 'Photo unavailable' : 'Photo')
      : (effectiveState === 'waiting' ? 'Waiting for photo' : 'Photo unavailable');
  const verboseCaption = verboseStatus && isSent
    ? effectiveState === 'uploading' ? 'Uploading'
      : effectiveState === 'queuedOffline' ? 'Waiting for connection'
      : effectiveState === 'queued' || effectiveState === 'waiting' ? 'Queued'
      : effectiveState === 'delivered' ? 'Saved on recipient’s device'
      : undefined
    : undefined;
  const bubbleStyle = [
    styles.bubble,
    isSent ? styles.sent : styles.received,
    status === 'failed' && styles.failed,
    status === 'sending' && styles.pending,
  ];
  const a11yLabel = messageAccessibilityLabel(effectiveMessage);
  const content = (
    <>
      {uri ? (
        <Image
          accessible
          accessibilityLabel={label}
          style={styles.image}
          source={{ uri }}
          resizeMode="contain"
          onError={() => setPhotoState({ status: 'missing', key: itemKey, state })}
        />
      ) : (
        <Text
          style={textStyle}
          accessibilityLiveRegion={effectiveLoadStatus === 'missing' && placeholder === 'Photo unavailable' ? 'polite' : undefined}
        >
          {placeholder}
        </Text>
      )}
      {caption ? <Text style={[styles.caption, textStyle]}>{caption}</Text> : null}
      {effectiveState === 'permissionRequired' && <Text style={textStyle}>{DELIVERY_DENIED_HINT}</Text>}
      {hint ? <Text style={textStyle} accessibilityLiveRegion="polite">{hint}</Text> : null}
      {verboseCaption ? <Text style={[styles.statusCaption, textStyle]}>{verboseCaption}</Text> : null}
      <MessageMeta
        timestamp={message.timestamp}
        status={status}
        color={textStyle.color}
        style={isSent ? styles.sentMeta : styles.receivedMeta}
      />
    </>
  );
  const isNonInteractive = !itemCanRetry && !isRetrying && !canOpen && !onLongPress;
  // RN Web Pressable emits aria-disabled="true" on a role-less <div> when disabled.
  if (Platform.OS === 'web' && isNonInteractive) {
    return (
      <View accessible accessibilityLabel={a11yLabel} style={bubbleStyle}>
        {content}
      </View>
    );
  }
  const isDisabled = isRetrying || isNonInteractive;
  return (
    <Pressable
      disabled={isDisabled}
      onPress={retryable || canOpen ? handlePress : undefined}
      onLongPress={onLongPress}
      accessible
      accessibilityRole={itemCanRetry || isRetrying || canOpen ? 'button' : undefined}
      accessibilityState={isRetrying ? { busy: true, disabled: true } : undefined}
      aria-busy={isRetrying}
      accessibilityLabel={a11yLabel}
      accessibilityHint={effectiveState === 'permissionRequired' ? DELIVERY_DENIED_HINT :
        retryable ? 'Double tap to retry sending' : canOpen ? 'Double tap to view photo' : undefined}
      accessibilityActions={onLongPress ? [{ name: 'options', label: 'Message options' }] : undefined}
      onAccessibilityAction={onLongPress ? (event) => {
        if (event.nativeEvent.actionName === 'options') onLongPress();
      } : undefined}
      style={bubbleStyle}
    >
      {content}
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
  caption: { fontSize: 15, lineHeight: 20, maxWidth: 196, flexShrink: 1 },
  sentText: { color: colors.onAction },
  receivedText: { color: colors.onReceivedBubble },
  statusCaption: { fontSize: 11 },
  sentMeta: { alignSelf: 'flex-end' },
  receivedMeta: { alignSelf: 'flex-start' },
}));
