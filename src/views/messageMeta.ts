import type { ChatMessage } from '../service/Messenger';

export type SendStatus = 'sending' | 'failed' | 'sent';

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as HH:mm. */
export function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Texts and photos share the same three send states; there are no read receipts. */
export function sendStatus(message: ChatMessage): SendStatus | undefined {
  if (!message.isSent) return undefined;
  const photo = message.photo?.state;
  if (photo) {
    if (photo === 'delivered') return 'sent';
    if (photo === 'uploading' || photo === 'queued' || photo === 'waiting') return 'sending';
    return 'failed';
  }
  if (message.failed) return 'failed';
  if (message.pending) return 'sending';
  return 'sent';
}

/** Photos stopped by a contact's phone change cannot be resent. */
export function canRetry(message: ChatMessage): boolean {
  return sendStatus(message) === 'failed' && message.photo?.state !== 'cancelled';
}

export function failureHint(message: ChatMessage): string {
  if (sendStatus(message) !== 'failed') return '';
  return canRetry(message) ? '(not sent – tap to retry)' : '(not sent)';
}

export function messageAccessibilityLabel(message: ChatMessage): string {
  const content = message.photo ? (message.isSent ? 'Sent photo' : 'Received photo') : message.text;
  return [content, formatMessageTime(message.timestamp), sendStatus(message)].filter(Boolean).join(', ');
}
