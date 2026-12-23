import '../test/chatHost';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, renderAsync, screen } from '@testing-library/react-native';
import QRCode, { type QRCodeProps } from 'react-native-qrcode-svg';
import * as Messenger from '../src/service/Messenger';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import TransferSendView from '../src/views/TransferSendView';

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('../src/service/Messenger', () => ({
  TransferRestoreError: class extends Error {},
  startReceivingTransfer: jest.fn(), completeReceivingTransfer: jest.fn(), cancelReceivingTransfer: jest.fn(),
  parseTransferQr: jest.fn(), describeTransferKey: jest.fn(), approveTransfer: jest.fn(),
}));
// chatHost stubs the receiving screen for unrelated app-shell tests.
const { default: TransferReceiveView } = jest.requireActual<typeof import('../src/views/TransferReceiveView')>(
  '../src/views/TransferReceiveView',
);
const offer = { qr: 'placeholder', identityKey: 'fixture', safetyCode: ['a', 'b', 'c', 'd'].map(c => c.repeat(5)).join(' ') };
const account = { userId: 'fixture', username: 'fixture' };
const onBack = jest.fn();
const onDone = jest.fn();
const tap = (label: string) => act(async () => { fireEvent.press(screen.getByLabelText(label)); });
const poll = () => act(async () => { await jest.advanceTimersByTimeAsync(3000); });

const receive = (mode: ThemeMode = 'dark') => renderAsync(
  <ThemeContext.Provider value={mode}>
    <TransferReceiveView onBack={onBack} onDone={onDone} />
  </ThemeContext.Provider>,
);

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  jest.mocked(Messenger.startReceivingTransfer).mockResolvedValue(offer);
  jest.mocked(Messenger.completeReceivingTransfer).mockResolvedValue(null);
  jest.mocked(Messenger.cancelReceivingTransfer).mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each(['dark', 'light'] as const)('pairs via the old phone and shows the same code before approval (%s)', async mode => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue(mode === 'light'
    ? { width: 320, height: 568, scale: 2, fontScale: 2 }
    : { width: 384, height: 820, scale: 2, fontScale: 1 });
  await receive(mode);
  expect(screen.getByText(/Profile → Move to a new phone/)).toBeTruthy();
  expect(screen.getByText(/Chats move encrypted.*your old phone/)).toBeTruthy();
  const qr: QRCodeProps = screen.UNSAFE_getByType(QRCode).props;
  expect(qr.value === offer.qr).toBe(true);
  expect(qr.color).toBe(palettes[mode].qrForeground);
  expect(qr.backgroundColor).toBe(palettes[mode].qrBackground);
  const code = screen.getByLabelText(/^Safety code /).props.accessibilityLabel;
  await screen.unmountAsync();

  jest.mocked(Messenger.parseTransferQr).mockReturnValue({ identityKey: offer.identityKey, secret: 'fixture' });
  jest.mocked(Messenger.describeTransferKey).mockResolvedValue({ safetyCode: offer.safetyCode });
  render(<TransferSendView account={account} onBack={onBack} onMoved={jest.fn()} />);
  expect(screen.getByText(/Move from my old phone/)).toBeTruthy();
  await tap('Scan code on new phone');
  await act(async () => { fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: qr.value }); });
  await act(async () => { await jest.advanceTimersByTimeAsync(150); });
  expect(screen.getByLabelText(/^Safety code /).props.accessibilityLabel === code).toBe(true);
  expect(screen.getByText(/signs you out and deletes .* from this phone/)).toBeTruthy();
  await tap('Cancel');
  expect(Messenger.approveTransfer).not.toHaveBeenCalled();
});

test.each([[384, 832], [320, 693], [240, 320]])('keeps a full white quiet square at %d × %d dp', async (width, height) => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue({ width, height, scale: 2, fontScale: 1 });
  await receive();
  const frame = screen.getByRole('image', { name: 'QR code for your old phone' });
  const { backgroundColor, borderRadius, padding } = Object.assign({}, ...[frame.props.style].flat());
  const { size } = screen.UNSAFE_getByType(QRCode).props;
  const cornerInset = borderRadius * (1 - Math.SQRT1_2);
  expect(backgroundColor).toBe(palettes.dark.qrBackground);
  expect(size).toBeGreaterThan(0);
  expect(padding - cornerInset).toBeGreaterThanOrEqual(4 * size / 21);
  expect(size + 2 * padding).toBeLessThanOrEqual(width - 40);
});

test('polling recovers in place after an error and completes only once', async () => {
  jest.mocked(Messenger.completeReceivingTransfer)
    .mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null).mockResolvedValue(account);
  await receive();
  await poll();
  expect(screen.getByText(/will keep trying/)).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(screen.queryByText(/Waiting for your old phone/)).toBeNull();
  await poll();
  expect(screen.queryByLabelText('Try again')).toBeNull();
  expect(screen.getByText(/Waiting for your old phone/)).toBeTruthy();
  await poll();
  await poll();
  expect(Messenger.startReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(Messenger.completeReceivingTransfer).toHaveBeenCalledTimes(3);
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith(account);
});

test('failed setup can be retried, and Cancel and Back share one pending cancellation', async () => {
  jest.mocked(Messenger.startReceivingTransfer).mockRejectedValueOnce(new Error('unavailable'));
  let finishCancel!: () => void;
  jest.mocked(Messenger.cancelReceivingTransfer).mockReturnValue(new Promise(resolve => { finishCancel = () => resolve(undefined); }));
  await receive();
  expect(screen.queryByRole('image')).toBeNull();
  await tap('Try again');
  expect(screen.getByRole('image', { name: 'QR code for your old phone' })).toBeTruthy();
  await tap('Cancel');
  expect(screen.getByLabelText('Back')).toBeDisabled();
  await tap('Back');
  await poll();
  expect(Messenger.completeReceivingTransfer).not.toHaveBeenCalled();
  expect(Messenger.cancelReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(onBack).not.toHaveBeenCalled();
  await act(async () => finishCancel());
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('a failed cancellation retries cleanup without offering to move the account again', async () => {
  jest.mocked(Messenger.cancelReceivingTransfer).mockRejectedValueOnce(new Error('storage unavailable'));
  await receive();
  await tap('Back');
  await poll();
  expect(screen.getByText(/Could not cancel/)).toBeTruthy();
  expect(screen.queryByRole('image')).toBeNull();
  expect(screen.queryByLabelText('Try again')).toBeNull();
  expect(Messenger.completeReceivingTransfer).not.toHaveBeenCalled();
  expect(onBack).not.toHaveBeenCalled();
  await tap('Cancel');
  expect(onBack).toHaveBeenCalledTimes(1);
});

test('shows prolonged wait guidance after 60 seconds without approval while continuing to poll', async () => {
  await receive();
  await act(async () => { await jest.advanceTimersByTimeAsync(59_000); });
  expect(screen.queryByText(/Still waiting/)).toBeNull();
  expect(screen.getByText(/Waiting for your old phone/)).toBeTruthy();

  await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
  const hint = screen.getByText('Still waiting — make sure your old phone scanned this code and approved the move.');
  expect(hint).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(screen.getByText(/Waiting for your old phone/)).toBeTruthy();

  jest.mocked(Messenger.completeReceivingTransfer).mockResolvedValueOnce(account);
  await poll();
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith(account);
});

test('preserves transient-error recovery after 60 seconds and restores prolonged wait guidance', async () => {
  await receive();
  await act(async () => { await jest.advanceTimersByTimeAsync(60_000); });
  expect(screen.getByText('Still waiting — make sure your old phone scanned this code and approved the move.')).toBeTruthy();

  jest.mocked(Messenger.completeReceivingTransfer)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(account);

  await poll();
  expect(screen.getByText(/will keep trying/)).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(screen.queryByText(/Waiting for your old phone/)).toBeNull();
  expect(screen.queryByText(/Still waiting/)).toBeNull();

  await poll();
  expect(screen.queryByLabelText('Try again')).toBeNull();
  expect(screen.getByText(/Waiting for your old phone/)).toBeTruthy();
  expect(screen.getByText('Still waiting — make sure your old phone scanned this code and approved the move.')).toBeTruthy();

  await poll();
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith(account);
});

test('poll-error Try again checks in place without tearing down QR, re-running setup, or dropping in-flight completion', async () => {
  let finishInFlight!: (value: typeof account | null) => void;
  jest.mocked(Messenger.completeReceivingTransfer)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(new Promise((resolve) => { finishInFlight = resolve; }));

  await receive();
  // First poll fails -> error and Try again appear, QR remains shown.
  await poll();
  expect(screen.getByRole('image', { name: 'QR code for your old phone' })).toBeTruthy();
  expect(screen.getByLabelText('Try again')).toBeTruthy();

  // Tapping Try again runs an immediate in-place completeReceivingTransfer check without calling startReceivingTransfer again.
  await tap('Try again');
  expect(Messenger.startReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(Messenger.completeReceivingTransfer).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('image', { name: 'QR code for your old phone' })).toBeTruthy();
  expect(screen.queryByLabelText('Try again')).toBeNull();
  expect(screen.getByText(/Waiting for your old phone/)).toBeTruthy();

  // Another poll fails -> Try again reappears; next background poll starts and stays in-flight.
  await poll();
  expect(screen.getByLabelText('Try again')).toBeTruthy();
  await act(async () => { jest.advanceTimersByTime(3000); });
  expect(Messenger.completeReceivingTransfer).toHaveBeenCalledTimes(4);

  // Tapping Try again while poll #4 is already in flight joins it instead of tearing down QR or dropping onDone(account).
  act(() => { fireEvent.press(screen.getByLabelText('Try again')); });
  expect(Messenger.startReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(Messenger.completeReceivingTransfer).toHaveBeenCalledTimes(4);
  expect(screen.getByRole('image', { name: 'QR code for your old phone' })).toBeTruthy();

  await act(async () => { finishInFlight(account); });
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith(account);
  expect(screen.queryByText(/already has an account/i)).toBeNull();
});

test('cancel racing with in-flight completion never invokes both onDone and onBack (completion wins first)', async () => {
  let finishPoll!: (value: typeof account | null) => void;
  let finishCancel!: () => void;
  jest.mocked(Messenger.completeReceivingTransfer).mockReturnValueOnce(
    new Promise((resolve) => { finishPoll = resolve; }),
  );
  jest.mocked(Messenger.cancelReceivingTransfer).mockReturnValueOnce(
    new Promise<Messenger.Account | undefined>((resolve) => { finishCancel = () => resolve(undefined); }),
  );

  await receive();
  // Start poll #1 (in-flight), then user taps Cancel.
  await act(async () => { jest.advanceTimersByTime(3000); });
  await tap('Cancel');

  // Completion settles first with account -> onDone runs; subsequent cancel settlement must NOT call onBack.
  await act(async () => { finishPoll(account); });
  await act(async () => { finishCancel(); });
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledWith(account);
  expect(onBack).not.toHaveBeenCalled();
});

test('cancel racing with in-flight completion never invokes both onDone and onBack (cancel wins first)', async () => {
  let finishPoll!: (value: typeof account | null) => void;
  let finishCancel!: () => void;
  jest.mocked(Messenger.completeReceivingTransfer).mockReturnValueOnce(
    new Promise((resolve) => { finishPoll = resolve; }),
  );
  jest.mocked(Messenger.cancelReceivingTransfer).mockReturnValueOnce(
    new Promise<Messenger.Account | undefined>((resolve) => { finishCancel = () => resolve(undefined); }),
  );

  await receive();
  await act(async () => { jest.advanceTimersByTime(3000); });
  await tap('Cancel');

  // Cancel settles first -> onBack runs; subsequent poll settlement must NOT call onDone.
  await act(async () => { finishCancel(); });
  await act(async () => { finishPoll(account); });
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onDone).not.toHaveBeenCalled();
});

test('cancel pressed after onDone does not run cancelReceivingTransfer or onBack', async () => {
  jest.mocked(Messenger.completeReceivingTransfer).mockResolvedValueOnce(account);
  await receive();
  await poll();
  expect(onDone).toHaveBeenCalledTimes(1);

  await tap('Cancel');
  expect(Messenger.cancelReceivingTransfer).not.toHaveBeenCalled();
  expect(onBack).not.toHaveBeenCalled();
});

test('Android hardwareBackPress routes through cancel, blocks while pending, and cleans up on unmount', async () => {
  const remove = jest.fn();
  const backSpy = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
  let finishFirstCancel!: () => void;
  let rejectFirstCancel!: (err: Error) => void;
  let finishRetryCancel!: () => void;
  jest.mocked(Messenger.cancelReceivingTransfer)
    .mockReturnValueOnce(new Promise<Messenger.Account | undefined>((resolve, reject) => {
      finishFirstCancel = () => resolve(undefined);
      rejectFirstCancel = reject;
    }))
    .mockReturnValueOnce(new Promise<Messenger.Account | undefined>((resolve) => { finishRetryCancel = () => resolve(undefined); }));

  const view = await receive();
  expect(backSpy).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));
  const hardwareBack = backSpy.mock.calls[backSpy.mock.calls.length - 1]![1];

  // First hardware Back initiates cancelReceivingTransfer and consumes the event (returns true).
  let handled = false;
  act(() => { handled = Boolean(hardwareBack()); });
  expect(handled).toBe(true);
  expect(Messenger.cancelReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(onBack).not.toHaveBeenCalled();

  // Pressing hardware Back again while cancelState === 'pending' is blocked (returns true, no duplicate call).
  act(() => { handled = Boolean(hardwareBack()); });
  expect(handled).toBe(true);
  expect(Messenger.cancelReceivingTransfer).toHaveBeenCalledTimes(1);
  expect(onBack).not.toHaveBeenCalled();

  // If cancel fails, hardware Back retries cancelReceivingTransfer rather than leaking pendingTransfer.
  await act(async () => { rejectFirstCancel(new Error('disk busy')); });
  expect(screen.getByText(/Could not cancel/)).toBeTruthy();
  expect(onBack).not.toHaveBeenCalled();

  act(() => { handled = Boolean(hardwareBack()); });
  expect(handled).toBe(true);
  expect(Messenger.cancelReceivingTransfer).toHaveBeenCalledTimes(2);
  expect(onBack).not.toHaveBeenCalled();

  await act(async () => { finishRetryCancel(); });
  expect(onBack).toHaveBeenCalledTimes(1);
  void finishFirstCancel;

  await view.unmountAsync();
  expect(remove).toHaveBeenCalled();
});
