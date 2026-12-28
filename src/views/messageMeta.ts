import type { ChatMessage } from '../service/Messenger';

export type SendStatus = 'sending' | 'sent' | 'delivered' | 'failed';

const pad = (n: number) => String(n).padStart(2, '0');

/** Local time as HH:mm. */
export function formatMessageTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A single checkmark means relay acceptance; a double checkmark requires a recipient receipt. */
export function sendStatus(message: ChatMessage): SendStatus | undefined {
  if (!message.isSent) return undefined;
  const photo = message.photo?.state;
  if (photo) {
    if (photo === 'delivered') return 'delivered';
    if (photo === 'queued' || photo === 'waiting') return 'sent';
    if (photo === 'uploading' || photo === 'queuedOffline') return 'sending';
    return 'failed';
  }
  if (message.held || message.cancelled || message.textOutcome || message.failed || message.failureReason) return 'failed';
  if (message.pending || message.queued) return 'sending';
  return 'sent';
}

function isFailedSend(message: ChatMessage): boolean {
  if (!message.isSent) return false;
  if (message.photo) return sendStatus(message) === 'failed';
  return !message.queued && !message.held && !message.cancelled && !message.textOutcome && Boolean(message.failed || message.failureReason);
}

/** Photos stopped by a contact's phone change cannot be resent. */
export function canRetry(message: ChatMessage): boolean {
  return (isFailedSend(message) && message.photo?.state !== 'cancelled') ||
    (message.isSent && message.textOutcome === 'delivery uncertain' && !!message.retryExact);
}

export function failureHint(message: ChatMessage): string {
  if (!isFailedSend(message)) return '';
  if (message.photo?.state === 'expired') return '(delivery unconfirmed – tap to retry)';
  if (message.failureReason === 'inboxFull') return '(inbox full – tap to retry later)';
  return canRetry(message) ? '(not sent – tap to retry)' : '(not sent)';
}

export function textStatusLabel(message: ChatMessage): string | undefined {
  if (!message.isSent) return undefined;
  if (message.held) return 'Not sent — awaiting verification';
  if (message.cancelled) return 'Not sent — cancelled';
  if (message.textOutcome) return message.textOutcome;
  if (message.failed || message.failureReason) return 'failed';
  if (message.queued) return 'Waiting for connection';
  if (message.pending) return 'sending';
  return 'Sent to server';
}

export function visibleTextStatusLabel(item: ChatMessage, verbose = false): string | undefined {
  const label = textStatusLabel(item);
  if (!label) return undefined;
  if (verbose) return label;
  return item.held || item.cancelled || item.textOutcome || item.failed || item.failureReason ? label : undefined;
}

export function messageAccessibilityLabel(message: ChatMessage, resolvedReplyAuthor?: string): string {
  const replyAuthor = resolvedReplyAuthor !== undefined ? resolvedReplyAuthor : message.replyTo?.author;
  const reply = message.replyTo
    ? (replyAuthor ? `Reply to ${replyAuthor}: ${message.replyTo.snippet}` : `Reply: ${message.replyTo.snippet}`)
    : undefined;
  if (message.photo) {
    const state = message.photo.state;
    const caption = message.caption?.trim();
    const photoStatus = state === 'delivered' ? (message.isSent ? 'Saved on recipient’s device' : 'Saved on this device')
      : state === 'permissionRequired' ? 'Delivery not allowed' : state === 'expired' ? 'Delivery unconfirmed'
      : state === 'cancelled' ? 'Transfer stopped'
      : state === 'queuedOffline' ? 'Waiting for connection'
      : state === 'queued' || (state === 'waiting' && message.isSent) ? 'Sent to server'
      : sendStatus(message);
    return [reply, message.isSent ? 'Sent photo' : 'Received photo', caption, formatMessageTime(message.timestamp), photoStatus].filter(Boolean).join(', ');
  }
  const status = message.failureReason === 'inboxFull' ? 'Inbox full, retry later' : textStatusLabel(message);
  return [reply, message.text, formatMessageTime(message.timestamp), status].filter(Boolean).join(', ');
}
