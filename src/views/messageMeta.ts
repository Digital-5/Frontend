import type { ChatMessage } from '../service/Messenger';

export type SendStatus = 'sending' | 'failed' | 'held' | 'cancelled' | 'sent' | NonNullable<ChatMessage['textOutcome']>;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as HH:mm. */
export function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function sendStatus(message: ChatMessage): SendStatus | undefined {
  if (!message.isSent) return undefined;
  if (message.held) return 'held';
  if (message.cancelled) return 'cancelled';
  if (message.textOutcome) return message.textOutcome;
  if (message.failed) return 'failed';
  if (message.pending) return 'sending';
  return 'sent';
}

const labels = { sent: 'Sent to server', held: 'Not sent — awaiting verification', cancelled: 'Not sent — cancelled',
  sending: 'sending', failed: 'failed', 'delivery uncertain': 'delivery uncertain', 'not sent': 'not sent' };

export function textStatusLabel(message: ChatMessage): string | undefined {
  const status = sendStatus(message);
  return status && labels[status];
}

export function messageAccessibilityLabel(message: ChatMessage): string {
  const status = textStatusLabel(message);
  return [message.text, formatMessageTime(message.timestamp), status].filter(Boolean).join(', ');
}