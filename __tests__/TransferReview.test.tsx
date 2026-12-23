import '../test/chatHost';
import { ActivityIndicator, BackHandler } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { CONFIRM_BEAT_MS, SCANNER_COOLDOWN_MS } from '../src/components/QrScanner';
import TransferSendView, { Progress, SafetyCode } from '../src/views/TransferSendView';
import { ThemeContext } from '../src/theme/useTheme';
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
const scanQr = async (data: string, fakeTimers = false) => {
  await act(async () => {
    fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data });
  });
  await act(async () => {
    if (fakeTimers) {
      await jest.advanceTimersByTimeAsync(CONFIRM_BEAT_MS);
    } else {
      await new Promise((resolve) => setTimeout(resolve, CONFIRM_BEAT_MS + 10));
    }
  });
};
const onMoved = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Messenger.parseTransferQr).mockReset().mockReturnValue({ identityKey: 'key', secret: 'secret' });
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
    await scanQr('fixture');
    await tap('Codes match, move account');
  });

  test('after takeover only local cleanup can be retried, without approving the move again', async () => {
    jest.mocked(Messenger.approveTransfer).mockResolvedValueOnce({ expiresAt: Date.now() + 60000, transferId: 'move', receipt: 'proof' });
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
  test('invalid QR shows inline Not a phone-move code alert without freezing and immediately accepts a valid QR', async () => {
    const onBack = jest.fn();
    jest.mocked(Messenger.parseTransferQr)
      .mockReturnValueOnce(null)
      .mockReturnValue({ identityKey: 'valid-key', secret: 'valid-secret' });
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={onBack} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'https://example.com' });
    });

    expect(screen.queryByText(/The move didn['’]t work/i)).toBeNull();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/not a phone-move code/i);
    expect(alert).toHaveTextContent(/no move was attempted/i);
    expect(alert).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(Messenger.describeTransferKey).not.toHaveBeenCalled();
    expect(Messenger.approveTransfer).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Back')).not.toBeDisabled();
    expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();

    // Scanner stays live: pointing at the valid transfer QR succeeds immediately without reopening.
    await scanQr('d5-transfer:valid-key');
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
    expect(screen.getByRole('alert')).toHaveTextContent(/not a phone-move code/i);

    await tap('Cancel');
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();

    await tap('Scan code on new phone');
    await act(async () => {
      fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'not-d5' });
    });
    await act(async () => { fireEvent.press(screen.getByLabelText('Back')); });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test('always uses unified custom QrScanner even when Google Code Scanner reports available, with 1.5s same-payload cooldown', async () => {
    jest.useFakeTimers();
    const cameraMock = jest.requireMock<{ CameraView: unknown }>('expo-camera');
    const original = cameraMock.CameraView;
    const launchScanner = jest.fn().mockResolvedValue(undefined);
    const onModernBarcodeScanned = jest.fn(() => ({ remove: jest.fn() }));
    const React = require('react');
    cameraMock.CameraView = Object.assign(
      (props: Record<string, unknown>) => React.createElement('Camera', props),
      {
        isModernBarcodeScannerAvailable: true,
        onModernBarcodeScanned,
        launchScanner,
      },
    );
    try {
      jest.mocked(Messenger.parseTransferQr)
        .mockReturnValueOnce(null)
        .mockReturnValue({ identityKey: 'valid-key', secret: 'valid-secret' });
      render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
      await tap('Scan code on new phone');

      expect(launchScanner).not.toHaveBeenCalled();
      expect(onModernBarcodeScanned).not.toHaveBeenCalled();
      expect(screen.getByTestId('transfer-scanner-host')).toBeTruthy();
      expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();

      const camera = screen.UNSAFE_getByProps({ facing: 'back' });
      await act(async () => { fireEvent(camera, 'barcodeScanned', { data: 'd5:contact:v1?u=alice99' }); });
      expect(screen.getByRole('alert')).toHaveTextContent(/not a phone-move code/i);
      expect(Messenger.parseTransferQr).toHaveBeenCalledTimes(1);

      // Same wrong QR within 1.5s cooldown is ignored.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(SCANNER_COOLDOWN_MS - 300);
        fireEvent(camera, 'barcodeScanned', { data: 'd5:contact:v1?u=alice99' });
      });
      expect(Messenger.parseTransferQr).toHaveBeenCalledTimes(1);

      // Valid transfer QR is accepted immediately.
      await scanQr('d5-transfer:1:valid', true);
      expect(screen.getByRole('header', { name: 'Compare the safety code' })).toBeTruthy();
    } finally {
      cameraMock.CameraView = original;
      jest.useRealTimers();
    }
  });

  test('real move failure still shows The move did not work', async () => {
    jest.mocked(Messenger.approveTransfer).mockRejectedValueOnce(new Error('network error'));
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await scanQr('fixture');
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
    jest.mocked(Messenger.approveTransfer).mockResolvedValueOnce({
      expiresAt: Date.now() + expiresInMs,
      transferId: 'move',
      receipt: 'proof',
    });
    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await scanQr('fixture', true);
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

  test('failed cancel forces a fresh post-cancel transferState poll instead of joining a stale pre-cancel poll', async () => {
    let finishStalePoll!: (state: 'waiting' | 'moved' | 'expired') => void;
    let finishFreshPoll!: (state: 'waiting' | 'moved' | 'expired') => void;
    jest.mocked(Messenger.transferState)
      .mockReturnValueOnce(new Promise((resolve) => { finishStalePoll = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { finishFreshPoll = resolve; }));
    jest.mocked(Messenger.cancelTransfer).mockRejectedValueOnce(new Error('401 unauthorized'));

    // Enter waiting: poll #1 starts and stays in-flight (pre-cancel).
    await enterWaiting(60_000);
    expect(Messenger.transferState).toHaveBeenCalledTimes(1);

    // Tapping Cancel move fails -> MUST immediately start poll #2 (fresh post-cancel check), NOT join poll #1.
    act(() => { fireEvent.press(screen.getByLabelText('Cancel move')); });
    await act(async () => { await Promise.resolve(); });
    expect(Messenger.transferState).toHaveBeenCalledTimes(2);

    // Stale pre-cancel poll #1 resolving with 'waiting' must not clear the checking notice.
    await act(async () => { finishStalePoll('waiting'); });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not cancel. Checking whether your account has already moved.',
    );

    // Fresh post-cancel poll #2 returning 'moved' completes cleanup -> onMoved.
    await act(async () => { finishFreshPoll('moved'); });
    expect(Messenger.forgetMovedAccount).toHaveBeenCalledTimes(1);
    expect(onMoved).toHaveBeenCalledTimes(1);
  });

  test('failed cancel updates cancelNotice once post-cancel recheck returns waiting, and hides it when expiredUnreachable takes over', async () => {
    jest.mocked(Messenger.cancelTransfer).mockRejectedValueOnce(new Error('temporary error'));
    jest.mocked(Messenger.transferState)
      .mockResolvedValueOnce('waiting')
      .mockResolvedValueOnce('waiting')
      .mockRejectedValueOnce(new Error('offline'));

    await enterWaiting(3000);
    await tap('Cancel move');

    // Post-cancel recheck succeeded as 'waiting': notice must no longer say "Checking whether your account has already moved."
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Could not cancel. Try again.');
    expect(screen.queryByText(/Checking whether your account has already moved/i)).toBeNull();

    // Advance past 0:00 with offline poll -> expiredUnreachable takes over with ONLY one alert (no stacked alerts!).
    await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('Approval time ended. Check your connection to confirm whether your account moved.');
  });

  test('countdown ticks smoothly every 1 second and transitions past 0:00 even while a poll hangs', async () => {
    jest.mocked(Messenger.transferState).mockReturnValue(new Promise(() => {}));

    await enterWaiting(4000);
    expect(screen.getByText('Approval expires in 0:04.')).toBeTruthy();

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(screen.getByText('Approval expires in 0:03.')).toBeTruthy();

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(screen.getByText('Approval expires in 0:02.')).toBeTruthy();

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(screen.getByText('Approval expires in 0:01.')).toBeTruthy();

    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(screen.queryByText(/Approval expires in 0:00/)).toBeNull();
    expect(screen.getByText('Checking whether the move finished…')).toBeTruthy();
  });
});

describe('camera permission UX, guards, and stale scan recovery', () => {
  test('catches camera permission request rejections without alarmist copy and recovers on Try again', async () => {
    const cameraMock = jest.requireMock<{
      Camera: {
        getCameraPermissionsAsync: () => Promise<unknown>;
        requestCameraPermissionsAsync: () => Promise<unknown>;
      };
    }>('expo-camera');
    const origGet = cameraMock.Camera.getCameraPermissionsAsync;
    const origReq = cameraMock.Camera.requestCameraPermissionsAsync;
    let rejectPermission!: (err: Error) => void;
    cameraMock.Camera.getCameraPermissionsAsync = jest.fn(async () => ({ granted: false, canAskAgain: true }));
    cameraMock.Camera.requestCameraPermissionsAsync = jest.fn(
      () => new Promise((_res, rej) => { rejectPermission = rej; }),
    );

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);

      await act(async () => {
        const btn = screen.getByLabelText('Scan code on new phone');
        fireEvent.press(btn);
        fireEvent.press(btn);
      });
      expect(cameraMock.Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);

      await act(async () => { rejectPermission(new Error('camera service down')); });
      await act(async () => { await Promise.resolve(); });
      expect(unhandled).toEqual([]);
      expect(screen.getByRole('alert')).toHaveTextContent(/Could not start the camera/i);
      expect(screen.queryByText(/The move didn['’]t work/i)).toBeNull();
      expect(screen.queryByText(/Android settings/i)).toBeNull();
      expect(screen.queryByLabelText('Open settings')).toBeNull();

      cameraMock.Camera.getCameraPermissionsAsync = jest.fn(async () => ({ granted: true, canAskAgain: true }));
      await tap('Try again');
      expect(screen.getByTestId('qr-scanner-canvas')).toBeTruthy();
    } finally {
      process.off('unhandledRejection', onUnhandled);
      cameraMock.Camera.getCameraPermissionsAsync = origGet;
      cameraMock.Camera.requestCameraPermissionsAsync = origReq;
    }
  });

  test('shows platform-neutral copy and Open settings button when camera permission is permanently blocked (canAskAgain === false)', async () => {
    const cameraMock = jest.requireMock<{
      Camera: {
        getCameraPermissionsAsync: () => Promise<unknown>;
        requestCameraPermissionsAsync: () => Promise<unknown>;
      };
    }>('expo-camera');
    const rnMock = jest.requireMock<Record<string, unknown>>('react-native');
    const origGet = cameraMock.Camera.getCameraPermissionsAsync;
    const origReq = cameraMock.Camera.requestCameraPermissionsAsync;
    const origLinking = rnMock.Linking;
    const openSettings = jest.fn(async () => {});
    rnMock.Linking = { openSettings };
    cameraMock.Camera.getCameraPermissionsAsync = jest.fn(async () => ({ granted: false, canAskAgain: false }));
    cameraMock.Camera.requestCameraPermissionsAsync = jest.fn(async () => ({ granted: false, canAskAgain: false }));

    try {
      render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
      await tap('Scan code on new phone');

      expect(screen.getByRole('alert')).toHaveTextContent(/device settings/i);
      expect(screen.queryByText(/The move didn['’]t work/i)).toBeNull();
      expect(screen.queryByText(/Android settings/i)).toBeNull();

      await tap('Open settings');
      expect(openSettings).toHaveBeenCalledTimes(1);
    } finally {
      cameraMock.Camera.getCameraPermissionsAsync = origGet;
      cameraMock.Camera.requestCameraPermissionsAsync = origReq;
      rnMock.Linking = origLinking;
    }
  });

  test('cancelling back to intro discards a late describeTransferKey settlement instead of hijacking to confirm', async () => {
    let resolveDescribe!: (val: { safetyCode: string }) => void;
    jest.mocked(Messenger.describeTransferKey)
      .mockReturnValueOnce(new Promise((resolve) => { resolveDescribe = resolve; }))
      .mockResolvedValueOnce({ safetyCode: '9999 8888 7777 6666' });

    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');

    // Barcode scanned triggers slow describeTransferKey, then user taps Cancel back to intro.
    await scanQr('d5-transfer:stale');
    await tap('Cancel');
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();

    // Late resolution from the cancelled scan must be discarded.
    await act(async () => { resolveDescribe({ safetyCode: '1111 2222 3333 4444' }); });
    expect(screen.queryByRole('header', { name: 'Compare the safety code' })).toBeNull();
    expect(screen.getByText('Scan code on new phone')).toBeTruthy();

    // A fresh scan afterwards still works normally.
    await tap('Scan code on new phone');
    await scanQr('d5-transfer:fresh');
    expect(screen.getByRole('header', { name: 'Compare the safety code' })).toBeTruthy();
  });
});

describe('responsive layout, accessibility, and reduced motion', () => {
  test('wraps a 30-char Hero username cleanly, hides decorative icons/step badges, and uses #000000 cameraFrame in light mode', async () => {
    const longUsername = 'a'.repeat(30);
    render(
      <ThemeContext.Provider value="light">
        <TransferSendView
          account={{ userId: 'fixture', username: longUsername }}
          onBack={jest.fn()}
          onMoved={onMoved}
        />
      </ThemeContext.Provider>,
    );

    const heroTitle = screen.getByRole('header', { name: `Move @${longUsername}` });
    const heroStyle = Object.assign({}, ...[heroTitle.props.style].flat(Infinity).filter(Boolean));
    expect(heroStyle).toMatchObject({ maxWidth: '100%', flexShrink: 1 });

    // Decorative hero icon, step badges, and move-notice icon must all carry aria-hidden + native hide props.
    const stepOne = screen.getByText('1', { includeHiddenElements: true }).parent!;
    expect(stepOne).toHaveProp('aria-hidden', true);
    expect(stepOne).toHaveProp('accessible', false);
    expect(stepOne).toHaveProp('accessibilityElementsHidden', true);
    expect(stepOne).toHaveProp('importantForAccessibility', 'no-hide-descendants');

    const hiddenNodes = screen.UNSAFE_getAllByProps({ 'aria-hidden': true });
    // At least Hero icon + Step 1 + Step 2 + MoveNotice icon = 4 decorative wrappers.
    expect(hiddenNodes.length).toBeGreaterThanOrEqual(4);
    for (const node of hiddenNodes) {
      expect(node.props.accessibilityElementsHidden).toBe(true);
      expect(node.props.importantForAccessibility).toBe('no-hide-descendants');
    }

    // Camera frame uses #000000 even in light mode (no white flash).
    await tap('Scan code on new phone');
    const camera = screen.UNSAFE_getByProps({ facing: 'back' });
    const frameStyle = Object.assign({}, ...[camera.parent!.props.style].flat(Infinity).filter(Boolean));
    expect(frameStyle.backgroundColor).toBe('#000000');
  });

  test('announces expired phase with alert role and polite live region', async () => {
    jest.mocked(Messenger.approveTransfer).mockResolvedValueOnce({
      expiresAt: Date.now() + 60_000,
      transferId: 'move',
      receipt: 'proof',
    });
    jest.mocked(Messenger.transferState).mockResolvedValueOnce('expired');

    render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
    await tap('Scan code on new phone');
    await scanQr('fixture');
    await tap('Codes match, move account');

    expect(screen.getByRole('header', { name: 'The move expired' })).toBeTruthy();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/didn't finish in time/i);
    expect(alert).toHaveProp('accessibilityLiveRegion', 'polite');
  });

  test('formats spoken SafetyCode with comma-separated groups', () => {
    const { rerender } = render(<SafetyCode code="1234567890123456" />);
    expect(screen.getByLabelText('Safety code 1234, 5678, 9012, 3456')).toBeTruthy();

    rerender(<SafetyCode code="1234 5678 9012 3456" />);
    expect(screen.getByLabelText('Safety code 1234, 5678, 9012, 3456')).toBeTruthy();

    rerender(<SafetyCode code="11111 22222 33333 44444" />);
    expect(screen.getByLabelText('Safety code 11111, 22222, 33333, 44444')).toBeTruthy();
  });

  test('Progress respects useReducedMotion and replaces ActivityIndicator with a static icon', async () => {
    const rnMock = jest.requireMock<Record<string, unknown>>('react-native');
    const origAccessibilityInfo = rnMock.AccessibilityInfo;
    const isReduceMotionEnabled = jest.fn(async () => true);
    let listener: ((enabled: boolean) => void) | null = null;
    rnMock.AccessibilityInfo = {
      isReduceMotionEnabled,
      addEventListener: jest.fn((_event: string, cb: (enabled: boolean) => void) => {
        listener = cb;
        return { remove: jest.fn() };
      }),
    };
    try {
      render(<Progress text="Approving the new phone…" />);
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByRole('progressbar', { name: 'Approving the new phone…' })).toBeTruthy();
      expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();

      await act(async () => { listener?.(false); });
      expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
    } finally {
      rnMock.AccessibilityInfo = origAccessibilityInfo;
    }
  });
});
