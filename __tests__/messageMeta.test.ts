import { formatMessageTime, messageAccessibilityLabel, sendStatus } from '../src/views/messageMeta';
import type { ChatMessage } from '../src/service/Messenger';

const at = new Date(2026, 0, 1, 9, 5).getTime();
const msg = (extra: Partial<ChatMessage>): ChatMessage => ({ id: '1', text: 'ok', isSent: true, timestamp: at, ...extra });

describe('message bubble meta', () => {
  it('formats the local time as HH:mm', () => {
    expect(formatMessageTime(at)).toBe('09:05');
    expect(formatMessageTime(new Date(2026, 0, 1, 23, 59).getTime())).toBe('23:59');
  });

  it('derives the send status of own messages only', () => {
    expect(sendStatus(msg({ pending: true }))).toBe('sending');
    expect(sendStatus(msg({ failed: true }))).toBe('failed');
    expect(sendStatus(msg({ textOutcome: 'delivery uncertain' }))).toBe('delivery uncertain');
    expect(sendStatus(msg({ textOutcome: 'not sent' }))).toBe('not sent');
    expect(sendStatus(msg({}))).toBe('sent');
    expect(sendStatus(msg({ isSent: false }))).toBeUndefined();
  });

  it('includes time and status in the accessibility label', () => {
    expect(messageAccessibilityLabel(msg({ pending: true }))).toBe('ok, 09:05, sending');
    expect(messageAccessibilityLabel(msg({ isSent: false }))).toBe('ok, 09:05');
  });
});
