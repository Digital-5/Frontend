import '../test/chatHost';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import TransferSendView from '../src/views/TransferSendView';
import * as Messenger from '../src/service/Messenger';

jest.mock('../src/service/Messenger', () => ({
  parseTransferQr: jest.fn(), describeTransferKey: jest.fn(), approveTransfer: jest.fn(),
  cancelTransfer: jest.fn(), transferState: jest.fn(), forgetMovedAccount: jest.fn(),
  UnreadableEnvelopes: class extends Error {
    readonly ids: number[];
    readonly previousPhoneIds: number[];
    constructor(ids: number[], previousPhoneIds: number[] = []) {
      super();
      this.ids = ids;
      this.previousPhoneIds = previousPhoneIds;
    }
  },
}));
const tap = (label: string) => act(async () => { fireEvent.press(screen.getByText(label)); });
const onMoved = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Messenger.parseTransferQr).mockReset().mockReturnValue('key');
  jest.mocked(Messenger.describeTransferKey).mockReset().mockResolvedValue({ safetyCode: '12345' });
  jest.mocked(Messenger.approveTransfer).mockReset().mockRejectedValue(new Messenger.UnreadableEnvelopes([7, 13]));
  jest.mocked(Messenger.cancelTransfer).mockReset().mockResolvedValue(undefined);
  jest.mocked(Messenger.transferState).mockReset().mockResolvedValue('waiting');
  jest.mocked(Messenger.forgetMovedAccount).mockReset().mockResolvedValue(undefined);
});

describe('unreadable message review', () => {
  beforeEach(async () => {
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => { fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' }); });
    await tap('Codes match, move account');
  });

  test('after takeover only local cleanup can be retried, without approving the move again', async () => {
    jest.mocked(Messenger.approveTransfer).mockResolvedValueOnce({ expiresAt: Date.now() + 60000 });
    jest.mocked(Messenger.transferState).mockResolvedValueOnce('moved');
    jest.mocked(Messenger.forgetMovedAccount).mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce(undefined);
    await tap('Retry without discarding');
    expect(screen.getByText(/your account has moved/i)).toBeTruthy();
    expect(screen.getByLabelText('Back').props.disabled).toBe(true);
    expect(screen.queryByText(/still works on this phone/i)).toBeNull();
    expect(screen.queryByText('Cancel move')).toBeNull();
    expect(onMoved).not.toHaveBeenCalled();
    await tap('Retry cleanup');
    expect(Messenger.forgetMovedAccount).toHaveBeenCalledTimes(2);
    expect(Messenger.transferState).toHaveBeenCalledTimes(1);
    expect(Messenger.approveTransfer).toHaveBeenCalledTimes(2);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  test('shows the affected IDs and lets the user keep them without a second approval', async () => {
    expect(screen.getByText('Envelope IDs: 7, 13')).toBeTruthy();
    expect(screen.getByText('Discard these 2 messages and continue')).toBeTruthy();
    await tap('Cancel move');
    expect(Messenger.approveTransfer).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();
  });

  test('only the discard action passes the displayed IDs', async () => {
    await tap('Retry without discarding');
    expect(jest.mocked(Messenger.approveTransfer).mock.lastCall?.[2]).toBeUndefined();
    await tap('Discard these 2 messages and continue');
    expect(jest.mocked(Messenger.approveTransfer).mock.lastCall?.[2]).toEqual([7, 13]);
  });

  test('a previous-phone decision identifies the affected subset and requires explicit confirmation', async () => {
    jest.mocked(Messenger.approveTransfer).mockRejectedValueOnce(new Messenger.UnreadableEnvelopes([7, 13], [13]));
    await tap('Retry without discarding');
    expect(screen.getByText(/different phone than the one you verified: 13\./)).toBeTruthy();
    await tap('Discard these 2 messages and continue');
    expect(jest.mocked(Messenger.approveTransfer).mock.lastCall?.slice(2)).toEqual([[7, 13], [13]]);
  });
});

describe('wrong QR recovery', () => {
  test('invalid QR shows Not a phone-move code with alert explanation and 1-tap Scan again', async () => {
    const onBack = jest.fn();
    jest.mocked(Messenger.parseTransferQr).mockReturnValueOnce(null).mockReturnValueOnce('valid-key');
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={onBack} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'https://example.com' });
    });

    expect(screen.getByRole('header', { name: 'Not a phone-move code' })).toBeTruthy();
    expect(screen.queryByText(/The move didn['’]t work/i)).toBeNull();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/no move was attempted/i);
    expect(alert).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(Messenger.describeTransferKey).not.toHaveBeenCalled();
    expect(Messenger.approveTransfer).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Back')).not.toBeDisabled();

    // 1-tap rescan goes directly back to scan phase (not intro).
    await tap('Scan again');
    expect(screen.queryByText('Scan code on new phone')).toBeNull();
    const camera = screen.UNSAFE_getByProps({ facing: 'back' });
    await act(async () => { fireEvent(camera, 'barcodeScanned', { data: 'd5-transfer:valid-key' }); });
    expect(screen.getByRole('header', { name: 'Compare the safety code' })).toBeTruthy();
  });

  test('invalid QR Cancel returns to intro and Back exits the screen', async () => {
    const onBack = jest.fn();
    jest.mocked(Messenger.parseTransferQr).mockReturnValue(null);
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={onBack} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'not-d5' });
    });
    expect(screen.getByRole('header', { name: 'Not a phone-move code' })).toBeTruthy();

    await tap('Cancel');
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();

    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'not-d5' });
    });
    await act(async () => { fireEvent.press(screen.getByLabelText('Back')); });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('invalid QR from the native scanner avoids The move did not work and relaunches on Scan again', async () => {
    const cameraMock = jest.requireMock<{ CameraView: unknown }>('expo-camera');
    const original = cameraMock.CameraView;
    let scannedCb: ((event: { data: string }) => void) | null = null;
    const launchScanner = jest.fn().mockResolvedValue(undefined);
    const dismissScanner = jest.fn().mockResolvedValue(undefined);
    const remove = jest.fn();
    cameraMock.CameraView = Object.assign(() => null, {
      isModernBarcodeScannerAvailable: true,
      onModernBarcodeScanned: jest.fn((cb: (event: { data: string }) => void) => {
        scannedCb = cb;
        return { remove };
      }),
      launchScanner,
      dismissScanner,
    });
    try {
      jest.mocked(Messenger.parseTransferQr).mockReturnValueOnce(null);
      render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
      await tap('Scan code on new phone');
      expect(launchScanner).toHaveBeenCalledTimes(1);
      await act(async () => { scannedCb?.({ data: 'https://example.com' }); });

      expect(screen.getByRole('header', { name: 'Not a phone-move code' })).toBeTruthy();
      expect(screen.queryByText(/The move didn['’]t work/i)).toBeNull();
      expect(screen.getByRole('alert')).toHaveTextContent(/no move was attempted/i);

      await tap('Scan again');
      expect(launchScanner).toHaveBeenCalledTimes(2);
    } finally {
      cameraMock.CameraView = original;
    }
  });

  test('real move failure still shows The move did not work', async () => {
    jest.mocked(Messenger.approveTransfer).mockRejectedValueOnce(new Error('network error'));
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' });
    });
    await tap('Codes match, move account');
    expect(screen.getByRole('header', { name: "The move didn't work" })).toBeTruthy();
    expect(screen.getByText('network error')).toBeTruthy();
  });
});

describe('waiting cancel guard and confirmation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const enterWaiting = async (expiresInMs = 60_000) => {
    jest.mocked(Messenger.approveTransfer).mockResolvedValueOnce({ expiresAt: Date.now() + expiresInMs });
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' });
    });
    await tap('Codes match, move account');
  };

  test('rapid Cancel move taps call cancelTransfer once, show busy, and confirm on intro', async () => {
    let finishCancel!: () => void;
    jest.mocked(Messenger.cancelTransfer).mockReturnValueOnce(new Promise<void>(resolve => { finishCancel = resolve; }));
    await enterWaiting(60_000);
    const pollsBeforeCancel = jest.mocked(Messenger.transferState).mock.calls.length;

    // Two rapid presses in one batch before re-render.
    await act(async () => {
      const btn = screen.getByLabelText('Cancel move');
      fireEvent.press(btn);
      fireEvent.press(btn);
    });
    expect(Messenger.cancelTransfer).toHaveBeenCalledTimes(1);
    const cancelBtn = screen.getByLabelText('Cancel move');
    expect(cancelBtn.props.disabled).toBe(true);
    expect(cancelBtn.props['aria-busy']).toBe(true);
    expect(cancelBtn.props.accessibilityState).toEqual({ disabled: true, busy: true });

    // Another tap and a poll tick while cancel is in-flight do nothing.
    await act(async () => { fireEvent.press(screen.getByLabelText('Cancel move')); });
    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    expect(Messenger.cancelTransfer).toHaveBeenCalledTimes(1);
    expect(Messenger.transferState).toHaveBeenCalledTimes(pollsBeforeCancel);

    await act(async () => { finishCancel(); });
    const notice = screen.getByText('Move cancelled. Your account still works on this phone.');
    expect(notice).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();
    expect(screen.getByLabelText('Back')).not.toBeDisabled();

    // Starting a new scan clears the notice.
    await tap('Scan code on new phone');
    await tap('Cancel');
    expect(screen.queryByText('Move cancelled. Your account still works on this phone.')).toBeNull();
  });

  test('failed cancel stays in waiting with Back locked, shows inline alert, rechecks status, and allows retry', async () => {
    const remove = jest.fn();
    const backSpy = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    try {
      jest.mocked(Messenger.cancelTransfer)
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(undefined);
      jest.mocked(Messenger.transferState)
        .mockResolvedValueOnce('waiting')
        .mockRejectedValueOnce(new Error('offline'));

      await enterWaiting(60_000);
      await tap('Cancel move');

      expect(screen.queryByRole('header', { name: "The move didn't work" })).toBeNull();
      expect(screen.queryByText(/still works on this phone/i)).toBeNull();
      expect(screen.queryByText(/Move cancelled/i)).toBeNull();
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Could not cancel. Checking whether your account has already moved.');
      expect(alert).toHaveProp('accessibilityLiveRegion', 'polite');
      // Immediately rechecked transferState and kept Back locked.
      expect(Messenger.transferState).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText('Back')).toBeDisabled();
      const hardwareBack = backSpy.mock.calls[backSpy.mock.calls.length - 1]?.[1];
      expect(hardwareBack?.()).toBe(true);

      // In-flight guard cleared so retrying Cancel move right from waiting succeeds.
      await tap('Cancel move');
      expect(Messenger.cancelTransfer).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Move cancelled. Your account still works on this phone.')).toBeTruthy();
      expect(screen.getByLabelText('Back')).not.toBeDisabled();
    } finally {
      backSpy.mockRestore();
    }
  });

  test('failed cancel after 401 takeover immediately rechecks and runs forgetMovedAccount -> onMoved', async () => {
    jest.mocked(Messenger.cancelTransfer).mockRejectedValueOnce(new Error('401 unauthorized'));
    jest.mocked(Messenger.transferState)
      .mockResolvedValueOnce('waiting')
      .mockResolvedValueOnce('moved');

    await enterWaiting(60_000);
    await tap('Cancel move');

    expect(screen.queryByRole('header', { name: "The move didn't work" })).toBeNull();
    expect(screen.queryByText(/still works on this phone/i)).toBeNull();
    expect(Messenger.transferState).toHaveBeenCalledTimes(2);
    expect(Messenger.forgetMovedAccount).toHaveBeenCalledTimes(1);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  test('Check now joins an already in-flight background poll instead of silently returning', async () => {
    let finishBackgroundPoll!: (state: 'waiting' | 'moved' | 'expired') => void;
    jest.mocked(Messenger.transferState)
      .mockResolvedValueOnce('waiting')
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(new Promise(resolve => { finishBackgroundPoll = resolve; }));

    await enterWaiting(3000);
    // t=3000ms: expired and poll failed -> shows Check now.
    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    expect(screen.getByLabelText('Check now')).toBeTruthy();

    // t=6000ms: background interval starts poll #3 (still pending).
    await act(async () => { jest.advanceTimersByTime(3000); });
    expect(Messenger.transferState).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText('Check now').props['aria-busy']).toBe(false);

    // Tapping Check now while poll #3 is in flight sets busy and awaits poll #3 without starting poll #4.
    act(() => { fireEvent.press(screen.getByLabelText('Check now')); });
    expect(Messenger.transferState).toHaveBeenCalledTimes(3);
    expect(screen.getByLabelText('Check now').props['aria-busy']).toBe(true);
    expect(screen.getByLabelText('Check now')).toBeDisabled();

    await act(async () => { finishBackgroundPoll('expired'); });
    expect(screen.getByRole('header', { name: 'The move expired' })).toBeTruthy();
  });

  test('sub-second remaining time rounds up to 0:01 (not expired), and 0ms remaining with no poll failure shows Checking whether the move finished', async () => {
    let finishBoundaryPoll!: (state: 'waiting' | 'moved' | 'expired') => void;
    jest.mocked(Messenger.transferState)
      .mockResolvedValueOnce('waiting')
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(new Promise(resolve => { finishBoundaryPoll = resolve; }));

    // 3400ms remaining: at t=3000ms, 400ms remains (would have rounded to 0 with Math.round!).
    await enterWaiting(3400);
    expect(screen.getByText('Approval expires in 0:04.')).toBeTruthy();

    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText('Approval expires in 0:01.')).toBeTruthy();
    expect(screen.queryByText(/Approval time ended/)).toBeNull();
    expect(screen.queryByLabelText('Check now')).toBeNull();

    // Now test exact 0ms boundary while poll succeeds as 'waiting' (or is checking without failure).
    jest.mocked(Messenger.transferState).mockResolvedValueOnce('waiting');
    await act(async () => {
      finishBoundaryPoll('waiting');
      await jest.advanceTimersByTimeAsync(3000);
    });
    expect(screen.queryByText(/Approval expires in 0:00/)).toBeNull();
    expect(screen.getByText('Checking whether the move finished…')).toBeTruthy();
    expect(screen.queryByText(/Approval time ended/)).toBeNull();
  });

  test('at 0:00 with unreachable server, shows post-expiry guidance and Check now while keeping Back blocked', async () => {
    const remove = jest.fn();
    const backSpy = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    try {
      let finishCheck!: (state: 'waiting' | 'moved' | 'expired') => void;
      jest.mocked(Messenger.transferState)
        .mockResolvedValueOnce('waiting')
        .mockRejectedValueOnce(new Error('offline'))
        .mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve; }));

      await enterWaiting(3000);
      expect(screen.getByText('Approval expires in 0:03.')).toBeTruthy();
      expect(screen.queryByLabelText('Check now')).toBeNull();
      expect(screen.getByLabelText('Back')).toBeDisabled();

      // Advance to 0:00 where the poll fails (server unreachable).
      await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
      expect(screen.queryByText(/Approval expires in 0:00/)).toBeNull();
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent('Approval time ended. Check your connection to confirm whether your account moved.');
      expect(alert).toHaveProp('accessibilityLiveRegion', 'polite');
      expect(screen.getByLabelText('Check now')).toBeTruthy();
      expect(screen.getByLabelText('Cancel move')).toBeTruthy();
      // Safety rules stay intact until status is confirmed or cancelled.
      expect(screen.getByLabelText('Back')).toBeDisabled();
      const hardwareBack = backSpy.mock.calls[backSpy.mock.calls.length - 1]?.[1];
      expect(hardwareBack?.()).toBe(true);

      // Explicit "Check now" polls immediately and guards against double-taps.
      await act(async () => {
        const checkBtn = screen.getByLabelText('Check now');
        fireEvent.press(checkBtn);
        fireEvent.press(checkBtn);
      });
      expect(Messenger.transferState).toHaveBeenCalledTimes(3);
      expect(screen.getByLabelText('Check now').props['aria-busy']).toBe(true);
      expect(screen.getByLabelText('Check now')).toBeDisabled();

      await act(async () => { finishCheck('expired'); });
      expect(screen.getByRole('header', { name: 'The move expired' })).toBeTruthy();
      expect(screen.getByLabelText('Back')).not.toBeDisabled();
      expect(remove).toHaveBeenCalled();
    } finally {
      backSpy.mockRestore();
    }
  });

  test('Check now completes takeover cleanup when the account moved while offline', async () => {
    jest.mocked(Messenger.transferState)
      .mockResolvedValueOnce('waiting')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('moved');

    await enterWaiting(3000);
    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText('Approval time ended. Check your connection to confirm whether your account moved.')).toBeTruthy();

    await tap('Check now');
    expect(Messenger.forgetMovedAccount).toHaveBeenCalledTimes(1);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  test('transient poll failure before 0:00 keeps the countdown without showing post-expiry guidance', async () => {
    jest.mocked(Messenger.transferState)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('waiting');

    await enterWaiting(10_000);
    expect(screen.getByText('Approval expires in 0:10.')).toBeTruthy();
    expect(screen.queryByText(/Approval time ended/)).toBeNull();
    expect(screen.queryByLabelText('Check now')).toBeNull();

    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    expect(screen.getByText('Approval expires in 0:07.')).toBeTruthy();
    expect(screen.queryByText(/Approval time ended/)).toBeNull();
  });
});
