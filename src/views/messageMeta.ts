import type { ChatMessage } from '../service/Messenger';

export type SendStatus = 'sending' | 'failed' | 'held' | 'cancelled' | 'sent' | NonNullable<ChatMessage['textOutcome']>;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as HH:mm. */
export function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A photo checkmark requires a receipt. A text checkmark means relay acceptance, not a read receipt. */
export function sendStatus(message: ChatMessage): SendStatus | undefined {
  if (!message.isSent) return undefined;
  const photo = message.photo?.state;
  if (photo) {
    if (photo === 'delivered') return 'sent';
    if (photo === 'uploading' || photo === 'queued' || photo === 'waiting') return 'sending';
    return 'failed';
  }
  if (message.held) return 'held';
  if (message.cancelled) return 'cancelled';
  if (message.textOutcome) return message.textOutcome;
  if (message.failed) return 'failed';
  if (message.pending) return 'sending';
  return 'sent';
}

/** Photos stopped by a contact's phone change cannot be resent. */
export function canRetry(message: ChatMessage): boolean {
  return (sendStatus(message) === 'failed' && message.photo?.state !== 'cancelled') ||
    (message.textOutcome === 'delivery uncertain' && !!message.retryExact);
}

export function failureHint(message: ChatMessage): string {
  if (sendStatus(message) !== 'failed') return '';
  if (message.photo?.state === 'expired') return '(delivery unconfirmed – tap to retry)';
  if (message.failureReason === 'inboxFull') return '(inbox full – tap to retry later)';
  return canRetry(message) ? '(not sent – tap to retry)' : '(not sent)';
}

const labels = { sent: 'Sent to server', held: 'Not sent — awaiting verification', cancelled: 'Not sent — cancelled',
  sending: 'sending', failed: 'failed', 'delivery uncertain': 'delivery uncertain', 'not sent': 'not sent' };

export function textStatusLabel(message: ChatMessage): string | undefined {
  const status = sendStatus(message);
  return status && labels[status];
}

export function messageAccessibilityLabel(message: ChatMessage): string {
  if (message.photo) {
    const state = message.photo.state;
    const photoStatus = state === 'delivered' ? (message.isSent ? 'Saved on recipient’s device' : 'Saved on this device')
      : state === 'permissionRequired' ? 'Delivery not allowed' : state === 'expired' ? 'Delivery unconfirmed'
      : state === 'cancelled' ? 'Transfer stopped' : state === 'queued' ? 'Sent to server' : sendStatus(message);
    return [message.isSent ? 'Sent photo' : 'Received photo', formatMessageTime(message.timestamp), photoStatus].filter(Boolean).join(', ');
  }
  const status = message.failureReason === 'inboxFull' ? 'Inbox full, retry later' : textStatusLabel(message);
  return [message.text, formatMessageTime(message.timestamp), status].filter(Boolean).join(', ');
}
