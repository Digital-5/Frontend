import type { ChatMessage } from '../service/Messenger';

export type SendStatus = 'sending' | 'failed' | 'sent';

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as HH:mm. */
export function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function sendStatus(message: ChatMessage): SendStatus | undefined {
  if (!message.isSent) return undefined;
  if (message.failed) return 'failed';
  if (message.pending) return 'sending';
  return 'sent';
}

export function messageAccessibilityLabel(message: ChatMessage): string {
  const status = sendStatus(message);
  return [message.text, formatMessageTime(message.timestamp), status].filter(Boolean).join(', ');
}
