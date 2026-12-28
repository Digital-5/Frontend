import {
  canRetry,
  failureHint,
  formatMessageTime,
  messageAccessibilityLabel,
  sendStatus,
  textStatusLabel,
  visibleTextStatusLabel,
  type SendStatus,
} from '../src/views/messageMeta';
import type { ChatMessage } from '../src/service/Messenger';

const at = new Date(2026, 0, 1, 9, 5).getTime();
const msg = (extra: Partial<ChatMessage>): ChatMessage => ({ id: '1', text: 'ok', isSent: true, timestamp: at, ...extra });
const photoMsg = (state: NonNullable<ChatMessage['photo']>['state'], extra: Partial<ChatMessage> = {}): ChatMessage =>
  msg({ text: '', photo: { state, transfer: 't1' }, ...extra });

describe('message bubble meta', () => {
  it('formats the local time as HH:mm', () => {
    expect(formatMessageTime(at)).toBe('09:05');
    expect(formatMessageTime(new Date(2026, 0, 1, 23, 59).getTime())).toBe('23:59');
  });

  it('derives the four-state send status for sent text messages only', () => {
    const cases: [Partial<ChatMessage>, SendStatus | undefined][] = [
      [{ pending: true }, 'sending'],
      [{ pending: true, queued: true }, 'sending'],
      [{ queued: true }, 'sending'],
      [{}, 'sent'],
      [{ failed: true }, 'failed'],
      [{ failed: true, failureReason: 'inboxFull' }, 'failed'],
      [{ failed: true, failureReason: 'deliveryDenied' }, 'failed'],
      [{ textOutcome: 'delivery uncertain' }, 'failed'],
      [{ textOutcome: 'not sent' }, 'failed'],
      [{ held: true }, 'failed'],
      [{ cancelled: true }, 'failed'],
      [{ isSent: false }, undefined],
    ];
    for (const [extra, expected] of cases) {
      expect(sendStatus(msg(extra))).toBe(expected);
    }
  });

  it('derives the four-state send status for sent photo messages only', () => {
    expect(sendStatus(photoMsg('uploading'))).toBe('sending');
    expect(sendStatus(photoMsg('queuedOffline'))).toBe('sending');
    expect(sendStatus(photoMsg('queued'))).toBe('sent');
    expect(sendStatus(photoMsg('waiting'))).toBe('sent');
    expect(sendStatus(photoMsg('delivered'))).toBe('delivered');
    expect(sendStatus(photoMsg('failed'))).toBe('failed');
    expect(sendStatus(photoMsg('expired'))).toBe('failed');
    expect(sendStatus(photoMsg('cancelled'))).toBe('failed');
    expect(sendStatus(photoMsg('permissionRequired'))).toBe('failed');
    expect(sendStatus(photoMsg('delivered', { isSent: false }))).toBeUndefined();
    expect(sendStatus(photoMsg('waiting', { isSent: false }))).toBeUndefined();
  });

  it('keeps retryability and failure hints restricted to genuinely retryable or failed sends', () => {
    expect(canRetry(msg({ failed: true }))).toBe(true);
    expect(canRetry(msg({ failed: true, failureReason: 'inboxFull' }))).toBe(true);
    expect(canRetry(msg({ textOutcome: 'delivery uncertain', retryExact: true }))).toBe(true);
    expect(canRetry(msg({ textOutcome: 'delivery uncertain' }))).toBe(false);
    expect(canRetry(msg({ textOutcome: 'not sent' }))).toBe(false);
    expect(canRetry(msg({ held: true }))).toBe(false);
    expect(canRetry(msg({ cancelled: true }))).toBe(false);
    expect(canRetry(photoMsg('failed'))).toBe(true);
    expect(canRetry(photoMsg('expired'))).toBe(true);
    expect(canRetry(photoMsg('permissionRequired'))).toBe(true);
    expect(canRetry(msg({ pending: true, queued: true }))).toBe(false);
    expect(canRetry(photoMsg('queuedOffline'))).toBe(false);
    expect(canRetry(photoMsg('cancelled'))).toBe(false);
    expect(canRetry(photoMsg('delivered'))).toBe(false);

    expect(failureHint(msg({ pending: true, queued: true }))).toBe('');
    expect(failureHint(photoMsg('queuedOffline'))).toBe('');
    expect(failureHint(msg({ failed: true }))).toBe('(not sent – tap to retry)');
    expect(failureHint(msg({ failed: true, failureReason: 'inboxFull' }))).toBe('(inbox full – tap to retry later)');
    expect(failureHint(msg({ textOutcome: 'delivery uncertain' }))).toBe('');
    expect(failureHint(msg({ textOutcome: 'delivery uncertain', retryExact: true }))).toBe('');
    expect(failureHint(msg({ textOutcome: 'not sent' }))).toBe('');
    expect(failureHint(msg({ held: true }))).toBe('');
    expect(failureHint(msg({ cancelled: true }))).toBe('');
    expect(failureHint(photoMsg('failed'))).toBe('(not sent – tap to retry)');
    expect(failureHint(photoMsg('expired'))).toBe('(delivery unconfirmed – tap to retry)');
    expect(failureHint(photoMsg('cancelled'))).toBe('(not sent)');
  });

  it('preserves descriptive text status labels across all text states', () => {
    expect(textStatusLabel(msg({}))).toBe('Sent to server');
    expect(textStatusLabel(msg({ pending: true }))).toBe('sending');
    expect(textStatusLabel(msg({ pending: true, queued: true }))).toBe('Waiting for connection');
    expect(textStatusLabel(msg({ failed: true }))).toBe('failed');
    expect(textStatusLabel(msg({ held: true }))).toBe('Not sent — awaiting verification');
    expect(textStatusLabel(msg({ cancelled: true }))).toBe('Not sent — cancelled');
    expect(textStatusLabel(msg({ textOutcome: 'delivery uncertain' }))).toBe('delivery uncertain');
    expect(textStatusLabel(msg({ textOutcome: 'not sent' }))).toBe('not sent');
    expect(textStatusLabel(msg({ isSent: false }))).toBeUndefined();
  });

  it('hides ordinary sent and sending labels unless verbose, while keeping exceptional labels visible', () => {
    expect(visibleTextStatusLabel(msg({}))).toBeUndefined();
    expect(visibleTextStatusLabel(msg({}), false)).toBeUndefined();
    expect(visibleTextStatusLabel(msg({}), true)).toBe('Sent to server');

    expect(visibleTextStatusLabel(msg({ pending: true }))).toBeUndefined();
    expect(visibleTextStatusLabel(msg({ pending: true }), true)).toBe('sending');

    expect(visibleTextStatusLabel(msg({ pending: true, queued: true }))).toBeUndefined();
    expect(visibleTextStatusLabel(msg({ pending: true, queued: true }), false)).toBeUndefined();
    expect(visibleTextStatusLabel(msg({ pending: true, queued: true }), true)).toBe('Waiting for connection');

    expect(visibleTextStatusLabel(msg({ held: true }))).toBe('Not sent — awaiting verification');
    expect(visibleTextStatusLabel(msg({ cancelled: true }))).toBe('Not sent — cancelled');
    expect(visibleTextStatusLabel(msg({ textOutcome: 'delivery uncertain' }))).toBe('delivery uncertain');
    expect(visibleTextStatusLabel(msg({ textOutcome: 'not sent' }))).toBe('not sent');
    expect(visibleTextStatusLabel(msg({ failed: true }))).toBe('failed');
    expect(visibleTextStatusLabel(msg({ failed: true, failureReason: 'inboxFull' }))).toBe('failed');
    expect(visibleTextStatusLabel(msg({ failed: true, failureReason: 'deliveryDenied' }))).toBe('failed');

    expect(visibleTextStatusLabel(msg({ isSent: false }))).toBeUndefined();
    expect(visibleTextStatusLabel(msg({ isSent: false }), true)).toBeUndefined();
  });

  it('includes time and full descriptive status in the accessibility label', () => {
    expect(messageAccessibilityLabel(msg({}))).toBe('ok, 09:05, Sent to server');
    expect(messageAccessibilityLabel(msg({ pending: true }))).toBe('ok, 09:05, sending');
    expect(messageAccessibilityLabel(msg({ pending: true, queued: true }))).toBe('ok, 09:05, Waiting for connection');
    expect(messageAccessibilityLabel(msg({ failed: true }))).toBe('ok, 09:05, failed');
    expect(messageAccessibilityLabel(msg({ failed: true, failureReason: 'inboxFull' }))).toBe('ok, 09:05, Inbox full, retry later');
    expect(messageAccessibilityLabel(msg({ held: true }))).toBe('ok, 09:05, Not sent — awaiting verification');
    expect(messageAccessibilityLabel(msg({ cancelled: true }))).toBe('ok, 09:05, Not sent — cancelled');
    expect(messageAccessibilityLabel(msg({ textOutcome: 'delivery uncertain' }))).toBe('ok, 09:05, delivery uncertain');
    expect(messageAccessibilityLabel(msg({ textOutcome: 'not sent' }))).toBe('ok, 09:05, not sent');
    expect(messageAccessibilityLabel(msg({ isSent: false }))).toBe('ok, 09:05');

    expect(messageAccessibilityLabel(photoMsg('uploading'))).toBe('Sent photo, 09:05, sending');
    expect(messageAccessibilityLabel(photoMsg('queuedOffline'))).toBe('Sent photo, 09:05, Waiting for connection');
    expect(messageAccessibilityLabel(photoMsg('queued'))).toBe('Sent photo, 09:05, Sent to server');
    expect(messageAccessibilityLabel(photoMsg('waiting'))).toBe('Sent photo, 09:05, Sent to server');
    expect(messageAccessibilityLabel(photoMsg('delivered'))).toBe('Sent photo, 09:05, Saved on recipient’s device');
    expect(messageAccessibilityLabel(photoMsg('failed'))).toBe('Sent photo, 09:05, failed');
    expect(messageAccessibilityLabel(photoMsg('expired'))).toBe('Sent photo, 09:05, Delivery unconfirmed');
    expect(messageAccessibilityLabel(photoMsg('cancelled'))).toBe('Sent photo, 09:05, Transfer stopped');
    expect(messageAccessibilityLabel(photoMsg('permissionRequired'))).toBe('Sent photo, 09:05, Delivery not allowed');
    expect(messageAccessibilityLabel(photoMsg('delivered', { isSent: false }))).toBe('Received photo, 09:05, Saved on this device');
    expect(messageAccessibilityLabel(photoMsg('waiting', { isSent: false }))).toBe('Received photo, 09:05');
  });

  it('prepends reply context to the accessibility label when replyTo is present', () => {
    const replyTo = { id: 'orig-1', author: 'Ada', snippet: 'Original message' };
    expect(messageAccessibilityLabel(msg({ replyTo }))).toBe(
      'Reply to Ada: Original message, ok, 09:05, Sent to server',
    );
    expect(messageAccessibilityLabel(msg({ isSent: false, replyTo }))).toBe(
      'Reply to Ada: Original message, ok, 09:05',
    );
    expect(messageAccessibilityLabel(photoMsg('delivered', { replyTo }))).toBe(
      'Reply to Ada: Original message, Sent photo, 09:05, Saved on recipient’s device',
    );
    expect(messageAccessibilityLabel(photoMsg('delivered', { isSent: false, replyTo }))).toBe(
      'Reply to Ada: Original message, Received photo, 09:05, Saved on this device',
    );
  });

  it('includes non-empty photo caption in the accessibility label and leaves captionless output unchanged', () => {
    const replyTo = { id: 'orig-1', author: 'Ada', snippet: 'Original message' };
    expect(messageAccessibilityLabel(photoMsg('delivered', { caption: 'Sunset' }))).toBe(
      'Sent photo, Sunset, 09:05, Saved on recipient’s device',
    );
    expect(messageAccessibilityLabel(photoMsg('delivered', { isSent: false, caption: '  Lake view  ', replyTo }))).toBe(
      'Reply to Ada: Original message, Received photo, Lake view, 09:05, Saved on this device',
    );
    expect(messageAccessibilityLabel(photoMsg('delivered', { caption: '' }))).toBe(
      'Sent photo, 09:05, Saved on recipient’s device',
    );
    expect(messageAccessibilityLabel(photoMsg('delivered', { caption: '   ' }))).toBe(
      'Sent photo, 09:05, Saved on recipient’s device',
    );
  });
});
