import '../test/chatHost';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { IdentityReview } from '../src/components/IdentityReview';
import SafetyNumber, { SAFETY_NUMBER_COLUMNS } from '../src/components/SafetyNumber';
import ChatHeader from '../src/components/ChatHeader';
import { PrivacyModal, ScreenPrivacy } from '../src/components/ScreenPrivacy';
import type { IdentityComparison } from '../src/service/Messenger';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import LucidFonts from '../src/theme/lucidFonts';
import { ThemeContext } from '../src/theme/useTheme';

const flatStyle = (style: unknown): Record<string, unknown> =>
  [style].flat(Infinity).reduce<Record<string, unknown>>(
    (acc, item) => (item && typeof item === 'object' ? { ...acc, ...(item as Record<string, unknown>) } : acc),
    {},
  );

const SAMPLE_SAFETY_NUMBER =
  '01234 56789 12345 67890 23456 78901 34567 89012 45678 90123 56789 10234';
const SAMPLE_QR_PAYLOAD = `D5:sn:1:${'A'.repeat(43)}:${'B'.repeat(43)}`;
const OTHER_SAFETY_NUMBER =
  '99999 88888 77777 66666 55555 44444 33333 22222 11111 00000 54321 98765';
const OTHER_QR_PAYLOAD = `D5:sn:1:${'C'.repeat(43)}:${'D'.repeat(43)}`;

const spoken = (value: string) =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .map((group) => group.split('').join(' '))
    .join(', ');

const comparison: IdentityComparison = {
  peer: 'peer',
  fingerprint: 'peer-hex-fp',
  safetyNumber: SAMPLE_SAFETY_NUMBER,
  qrPayload: SAMPLE_QR_PAYLOAD,
  revision: 0,
  heldIds: ['id1'],
};
const tap = (s: string) => act(async () => { fireEvent.press(screen.getByText(s)); });
const props = {
  isRequired: true,
  isVerified: false,
  hasHeld: true,
  onCancelHeld: jest.fn(),
  onCompare: jest.fn(),
  onMatch: jest.fn(),
  onMismatch: jest.fn(),
  onClearVerification: jest.fn(),
  onVerifyQr: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  props.onCompare.mockResolvedValue(comparison);
  props.onVerifyQr.mockResolvedValue('match');
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  jest.mocked(Clipboard.getStringAsync).mockResolvedValue('');
});
afterEach(() => { jest.restoreAllMocks(); });

const hasClippedMaxHeight = (node: unknown): boolean => {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasClippedMaxHeight);
  const el = node as { props?: { style?: unknown }; children?: unknown };
  const style = flatStyle(el.props?.style);
  if (typeof style.maxHeight === 'number') return true;
  return hasClippedMaxHeight(el.children);
};

test('shows ONE single symmetric 12x5 decimal safety number card + QR without clipping, never 2 cards or toggle switches, and only explicit match releases held text', async () => {
  const { toJSON } = render(<IdentityReview {...props} contactName="Alice" />);
  expect(screen.getByText(/hasn’t been sent/i)).toBeTruthy();
  await tap('Verify safety number');

  expect(screen.UNSAFE_getByProps({ accessibilityViewIsModal: true })).toBeTruthy();
  expect(hasClippedMaxHeight(toJSON())).toBe(false);

  // Strictly ONE symmetric card, NEVER two separate cards or a toggle switch.
  expect(screen.getAllByTestId('safety-number-card')).toHaveLength(1);
  expect(screen.queryByText('Your safety number')).toBeNull();
  expect(screen.queryByText('Alice’s safety number')).toBeNull();
  expect(screen.UNSAFE_queryAllByType(RN.Switch)).toHaveLength(0);

  expect(screen.getByText('Safety number with Alice')).toBeTruthy();
  expect(screen.getByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`)).toBeTruthy();
  expect(screen.getByRole('image', { name: 'Safety number QR code for Alice' })).toBeTruthy();
  expect(screen.UNSAFE_getByType(QRCode).props.value).toBe(SAMPLE_QR_PAYLOAD);
  expect(props.onMatch).not.toHaveBeenCalled();

  await tap('Mark as verified — send 1 held message');
  expect(props.onMatch).toHaveBeenCalledWith(comparison);
  expect(screen.queryByText('Safety number with Alice')).toBeNull();
});

test('falls back to Conversation safety number when contactName is omitted and pluralizes held count', async () => {
  const multiHeld = { ...comparison, heldIds: ['id1', 'id2'] };
  props.onCompare.mockResolvedValue(multiHeld);
  render(<IdentityReview {...props} />);
  await tap('Verify safety number');

  expect(screen.getByText('Conversation safety number')).toBeTruthy();
  expect(screen.getByLabelText(`Conversation safety number: ${spoken(SAMPLE_SAFETY_NUMBER)}`)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark as verified — send 2 held messages' })).toBeTruthy();
});

test('controlled open displays optional verification modal with explicit Mark as verified / Numbers don’t match buttons and Not now closes without verifying', async () => {
  props.onCompare.mockResolvedValue({ ...comparison, heldIds: [] });
  const onOpenChange = jest.fn();
  const { rerender } = render(
    <IdentityReview
      {...props}
      isRequired={false}
      isVerified={false}
      hasHeld={false}
      contactName="Alice"
      open={false}
      onOpenChange={onOpenChange}
    />,
  );
  expect(props.onCompare).not.toHaveBeenCalled();
  expect(screen.queryByText('Safety number with Alice')).toBeNull();

  await act(async () => {
    rerender(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={onOpenChange}
      />,
    );
  });

  expect(props.onCompare).toHaveBeenCalledTimes(1);
  expect(screen.getAllByTestId('safety-number-card')).toHaveLength(1);
  expect(screen.getByText('Safety number with Alice')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Mark as verified' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Numbers don’t match' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Numbers don’t match — cancel' })).toBeNull();
  expect(screen.UNSAFE_queryAllByType(RN.Switch)).toHaveLength(0);

  await tap('Not now');
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(props.onMismatch).not.toHaveBeenCalled();
});

test('already-verified contact shows Verified badge and explicit Clear verification button (never a toggle switch)', async () => {
  const unheld = { ...comparison, heldIds: [] };
  props.onCompare.mockResolvedValue(unheld);
  const onOpenChange = jest.fn();
  render(
    <IdentityReview
      {...props}
      isRequired={false}
      isVerified={true}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={onOpenChange}
    />,
  );

  await screen.findByText('Safety number with Alice');
  expect(screen.getByText('Verified')).toBeTruthy();
  expect(screen.UNSAFE_queryAllByType(RN.Switch)).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Mark as verified' })).toBeNull();
  const clearBtn = screen.getByRole('button', { name: 'Clear verification' });
  expect(clearBtn).toBeEnabled();

  await act(async () => { fireEvent.press(clearBtn); });
  expect(props.onClearVerification).toHaveBeenCalledWith(unheld);
  expect(props.onMismatch).not.toHaveBeenCalled();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  // Clearing verification must not surface a MITM mismatch alert.
  expect(screen.queryByRole('alert')).toBeNull();
});

test('Copy code copies the 60-digit safety number text to clipboard and announces confirmation', async () => {
  props.onCompare.mockResolvedValue({ ...comparison, heldIds: [] });
  render(
    <IdentityReview
      {...props}
      isRequired={false}
      isVerified={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  await screen.findByText('Safety number with Alice');

  await tap('Copy code');
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith(SAMPLE_SAFETY_NUMBER);
  expect(screen.getByText('Safety number copied.')).toBeTruthy();
});

test('Compare with clipboard validates 60 digits, auto-verifies on unheld match, and explains mismatch without dead end', async () => {
  const unheld = { ...comparison, heldIds: [] };
  props.onCompare.mockResolvedValue(unheld);
  render(
    <IdentityReview
      {...props}
      isRequired={false}
      isVerified={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  await screen.findByText('Safety number with Alice');

  // 1. Non-60-digit clipboard content
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce('hello world');
  await tap('Compare with clipboard');
  expect(screen.getByText(/does not contain a 60-digit safety number/i)).toBeTruthy();
  expect(props.onMatch).not.toHaveBeenCalled();

  // 2. Mismatched 60-digit clipboard content shows concrete next steps
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(OTHER_SAFETY_NUMBER);
  await tap('Compare with clipboard');
  const mismatchAlert = screen.getByRole('alert');
  expect(mismatchAlert).toHaveTextContent(/doesn’t match/i);
  expect(mismatchAlert).toHaveTextContent(/another trusted channel/i);
  expect(props.onMatch).not.toHaveBeenCalled();

  // 3. Matching 60-digit clipboard content (even with line breaks/extra whitespace) auto-verifies
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(
    SAMPLE_SAFETY_NUMBER.replace(/ /g, '\n'),
  );
  await tap('Compare with clipboard');
  expect(props.onMatch).toHaveBeenCalledWith(unheld);
  expect(screen.getByText(/matches clipboard.*marked as verified/i)).toBeTruthy();
  expect(screen.getByText('Verified')).toBeTruthy();
});

test('Compare with clipboard match when messages are held confirms match without bypassing explicit send approval', async () => {
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(SAMPLE_SAFETY_NUMBER);

  await tap('Compare with clipboard');
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(screen.getByText(/matches clipboard.*Mark as verified below to send 1 held message/i)).toBeTruthy();
});

describe('QR scan verification inside IdentityReview', () => {
  let latestOnBarcodeScanned: ((_e: { data: string }) => void) | undefined;
  let modernListener: ((_e: { data: string }) => void) | undefined;
  const mockRequestPermission = jest.fn();
  const cameraMod = jest.requireMock<Record<string, unknown>>('expo-camera');
  let originalCameraView: unknown;
  let originalUseCameraPermissions: unknown;

  beforeEach(() => {
    latestOnBarcodeScanned = undefined;
    modernListener = undefined;
    originalCameraView = cameraMod.CameraView;
    originalUseCameraPermissions = cameraMod.useCameraPermissions;
    mockRequestPermission.mockReset().mockResolvedValue({ granted: true });

    const React = require('react');
    const MockCameraView = Object.assign(
      (cameraProps: { onBarcodeScanned?: (_e: { data: string }) => void }) => {
        latestOnBarcodeScanned = cameraProps.onBarcodeScanned;
        return React.createElement('CameraView', cameraProps);
      },
      {
        isModernBarcodeScannerAvailable: false,
        onModernBarcodeScanned: jest.fn((cb: (_e: { data: string }) => void) => {
          modernListener = cb;
          return { remove: jest.fn() };
        }),
        launchScanner: jest.fn(async () => {}),
        dismissScanner: jest.fn(async () => {}),
      },
    );
    cameraMod.CameraView = MockCameraView;
    cameraMod.useCameraPermissions = jest.fn(() => [{ granted: true }, mockRequestPermission]);
  });

  afterEach(() => {
    cameraMod.CameraView = originalCameraView;
    cameraMod.useCameraPermissions = originalUseCameraPermissions;
  });

  test('matching QR scan auto-verifies an unheld conversation and displays verified confirmation', async () => {
    const unheld = { ...comparison, heldIds: [] };
    props.onCompare.mockResolvedValue(unheld);
    props.onVerifyQr.mockResolvedValueOnce('match');

    render(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await screen.findByText('Safety number with Alice');

    await tap('Scan QR code');
    expect(latestOnBarcodeScanned).toBeDefined();

    await act(async () => {
      latestOnBarcodeScanned?.({ data: SAMPLE_QR_PAYLOAD });
    });

    expect(props.onVerifyQr).toHaveBeenCalledWith(SAMPLE_QR_PAYLOAD, unheld);
    expect(props.onMatch).toHaveBeenCalledWith(unheld);
    expect(screen.getByText(/QR code matches.*marked as verified/i)).toBeTruthy();
    expect(screen.getByText('Verified')).toBeTruthy();
  });

  test('matching QR scan with held messages verifies, releases held batch, and closes modal', async () => {
    props.onVerifyQr.mockResolvedValueOnce('match');
    const onOpenChange = jest.fn();

    render(<IdentityReview {...props} contactName="Alice" onOpenChange={onOpenChange} />);
    await tap('Verify safety number');
    await tap('Scan QR code');

    await act(async () => {
      latestOnBarcodeScanned?.({ data: SAMPLE_QR_PAYLOAD });
    });

    expect(props.onVerifyQr).toHaveBeenCalledWith(SAMPLE_QR_PAYLOAD, comparison);
    expect(props.onMatch).toHaveBeenCalledWith(comparison);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Safety number with Alice')).toBeNull();
  });

  test('mismatched or invalid QR scan does not verify and surfaces actionable guidance', async () => {
    const unheld = { ...comparison, heldIds: [] };
    props.onCompare.mockResolvedValue(unheld);
    props.onVerifyQr.mockResolvedValueOnce('mismatch').mockResolvedValueOnce('invalid');

    render(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await screen.findByText('Safety number with Alice');

    await tap('Scan QR code');
    await act(async () => { latestOnBarcodeScanned?.({ data: OTHER_QR_PAYLOAD }); });
    expect(props.onMatch).not.toHaveBeenCalled();
    const mismatchAlert = screen.getByRole('alert');
    expect(mismatchAlert).toHaveTextContent(/QR code doesn’t match/i);
    expect(mismatchAlert).toHaveTextContent(/avoid sending sensitive info/i);

    await tap('Scan QR code');
    await act(async () => { latestOnBarcodeScanned?.({ data: 'https://example.com' }); });
    expect(props.onMatch).not.toHaveBeenCalled();
    expect(screen.getByText(/not a D5 safety number/i)).toBeTruthy();
  });

  test('modern barcode scanner verifies QR and Cancel scan / escape exits scanner without closing modal', async () => {
    const unheld = { ...comparison, heldIds: [] };
    props.onCompare.mockResolvedValue(unheld);
    const onOpenChange = jest.fn();

    render(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={onOpenChange}
      />,
    );
    await screen.findByText('Safety number with Alice');

    await tap('Scan QR code');
    expect(screen.getByRole('button', { name: 'Cancel scan' })).toBeTruthy();
    // First accessibilityEscape exits scanner back to the safety number card without closing modal.
    act(() => { fireEvent(screen.getByRole('button', { name: 'Cancel scan' }), 'accessibilityEscape'); });
    expect(screen.getByText('Safety number with Alice')).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalled();

    // Switch to modern scanner API and scan a match.
    (cameraMod.CameraView as { isModernBarcodeScannerAvailable: boolean }).isModernBarcodeScannerAvailable = true;
    await tap('Scan QR code');
    expect(modernListener).toBeDefined();
    await act(async () => { modernListener?.({ data: SAMPLE_QR_PAYLOAD }); });
    expect(props.onVerifyQr).toHaveBeenCalledWith(SAMPLE_QR_PAYLOAD, unheld);
    expect(props.onMatch).toHaveBeenCalledWith(unheld);
  });

  test('denied camera permission returns to the safety number card with fallback guidance', async () => {
    const unheld = { ...comparison, heldIds: [] };
    props.onCompare.mockResolvedValue(unheld);
    mockRequestPermission.mockResolvedValueOnce({ granted: false });
    cameraMod.useCameraPermissions = jest.fn(() => [{ granted: false }, mockRequestPermission]);

    render(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await screen.findByText('Safety number with Alice');

    await tap('Scan QR code');
    expect(screen.getByText(/Camera access was denied/i)).toBeTruthy();
    expect(screen.getByText('Safety number with Alice')).toBeTruthy();
  });

  test('rejected onVerifyQr clears stale review and shows error with Try again', async () => {
    const unheld = { ...comparison, heldIds: [] };
    props.onCompare.mockResolvedValue(unheld);
    props.onVerifyQr.mockRejectedValueOnce(new Error('code changed'));

    render(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await screen.findByText('Safety number with Alice');

    await tap('Scan QR code');
    await act(async () => { latestOnBarcodeScanned?.({ data: SAMPLE_QR_PAYLOAD }); });
    expect(screen.getByRole('alert')).toHaveTextContent(/Could not complete the check/i);
    expect(screen.queryByText('Safety number with Alice')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
});

test('VoiceOver accessibilityEscape closes an uncontrolled verification modal without verifying', async () => {
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');
  const card = screen.getByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`);
  act(() => { fireEvent(card, 'accessibilityEscape'); });
  expect(screen.queryByText('Safety number with Alice')).toBeNull();
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(props.onMismatch).not.toHaveBeenCalled();
});

test('VoiceOver accessibilityEscape calls onOpenChange(false) in controlled mode', async () => {
  const onOpenChange = jest.fn();
  props.onCompare.mockResolvedValue({ ...comparison, heldIds: [] });
  render(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={false}
      open={true}
      onOpenChange={onOpenChange}
    />,
  );
  const card = await screen.findByLabelText(`Conversation safety number: ${spoken(SAMPLE_SAFETY_NUMBER)}`);
  act(() => { fireEvent(card, 'accessibilityEscape'); });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(props.onMismatch).not.toHaveBeenCalled();
});

test('verification modal uses PrivacyModal so ScreenPrivacy covers it when covered', async () => {
  render(
    <ScreenPrivacy covered={true}>
      <IdentityReview {...props} contactName="Alice" />
    </ScreenPrivacy>,
  );
  await tap('Verify safety number');
  // One cover on ScreenPrivacy root and one inside PrivacyModal.
  expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
});

test('mismatch cancels held sends, closes modal, shows alert confirmation with actionable next steps, and can be dismissed', async () => {
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');
  await tap('Numbers don’t match — cancel');

  expect(props.onMismatch).toHaveBeenCalledWith(comparison);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(screen.queryByText('Safety number with Alice')).toBeNull();

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/held message.*cancelled/i);
  expect(alert).toHaveTextContent(/another trusted channel/i);
  expect(alert).toHaveTextContent(/avoid sending sensitive info/i);

  await tap('Dismiss');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('optional mismatch with no held sends closes modal, shows unverified alert confirmation, and returns empty on dismiss', async () => {
  props.onCompare.mockResolvedValue({ ...comparison, heldIds: [] });
  function ControlledHarness() {
    const [open, setOpen] = useState(true);
    return (
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={open}
        onOpenChange={setOpen}
      />
    );
  }
  const { toJSON } = render(<ControlledHarness />);
  await screen.findByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`);
  await tap('Numbers don’t match');

  expect(props.onMismatch).toHaveBeenCalledWith({ ...comparison, heldIds: [] });
  expect(screen.queryByText('Safety number with Alice')).toBeNull();

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/unverified/i);
  expect(alert).toHaveTextContent(/another trusted channel/i);

  await tap('Dismiss');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toJSON()).toBeNull();
});

test('locks actions while busy and shows alert feedback without retaining stale codes on failure', async () => {
  let rejectMatch!: (error: Error) => void;
  props.onMatch.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectMatch = reject; }));

  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');

  const matchBtn = screen.getByRole('button', { name: 'Mark as verified — send 1 held message' });
  act(() => { fireEvent.press(matchBtn); });
  expect(screen.getByRole('button', { name: 'Mark as verified — send 1 held message', busy: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Numbers don’t match — cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();

  // Repeated taps, requestClose, and escape during in-flight verification do not fire duplicate calls or close mid-flight.
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Mark as verified — send 1 held message' })); });
  act(() => { screen.UNSAFE_getByType(PrivacyModal).props.onRequestClose?.(); });
  act(() => {
    fireEvent(screen.getByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`), 'accessibilityEscape');
  });
  expect(props.onMatch).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Safety number with Alice')).toBeTruthy();

  await act(async () => { rejectMatch(new Error('code changed')); });
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/Could not complete the check/i);
  // Stale codes must be cleared so the user cannot confirm an outdated snapshot.
  expect(screen.queryByText('Safety number with Alice')).toBeNull();
  const retryButton = screen.getByRole('button', { name: 'Try again' });
  expect(retryButton).toBeEnabled();
  await tap('Try again');
  expect(props.onCompare).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Safety number with Alice')).toBeTruthy();
});

test('failed mismatch shows error alert instead of mismatch confirmation', async () => {
  props.onMismatch.mockRejectedValueOnce(new Error('stale'));
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');
  await tap('Numbers don’t match — cancel');

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/Could not complete the check/i);
  expect(alert).not.toHaveTextContent(/another trusted channel/i);
  expect(screen.queryByText('Safety number with Alice')).toBeNull();
});

test('failed compare from inline banner renders alert inline without opening the modal', async () => {
  props.onCompare.mockRejectedValueOnce(new Error('offline'));
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Verify safety number');

  expect(screen.getByRole('alert')).toHaveTextContent(/Could not complete the check/i);
  expect(screen.queryByText('Safety number with Alice')).toBeNull();
});

test('controlled open shows error alert inside modal when onCompare fails without looping, and Try again recovers', async () => {
  props.onCompare
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...comparison, heldIds: [] });

  render(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(/Could not complete the check/i);
  expect(props.onCompare).toHaveBeenCalledTimes(1);

  await tap('Try again');
  expect(props.onCompare).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`)).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each([
  ['Not now', () => { fireEvent.press(screen.getByRole('button', { name: 'Not now' })); }],
  ['onRequestClose', () => { screen.UNSAFE_getByType(PrivacyModal).props.onRequestClose?.(); }],
  ['onAccessibilityEscape', () => { fireEvent(screen.getByText('Loading safety number…'), 'accessibilityEscape'); }],
] as const)(
  '%s dismisses during pending onCompare and late resolution does not reopen the modal',
  async (_trigger, dismiss) => {
    let resolveCompare!: (result: IdentityComparison) => void;
    props.onCompare.mockImplementationOnce(() => new Promise<IdentityComparison>((resolve) => {
      resolveCompare = resolve;
    }));
    const onOpenChange = jest.fn();

    function ControlledHarness() {
      const [open, setOpen] = useState(true);
      return (
        <IdentityReview
          {...props}
          isRequired={false}
          isVerified={false}
          hasHeld={false}
          contactName="Alice"
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            setOpen(next);
          }}
        />
      );
    }

    render(<ControlledHarness />);
    expect(screen.getByText('Loading safety number…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled();

    act(() => { dismiss(); });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByText('Loading safety number…')).toBeNull();
    expect(screen.queryByText('Verify safety number')).toBeNull();

    await act(async () => { resolveCompare({ ...comparison, heldIds: [] }); });
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Safety number with Alice')).toBeNull();
    expect(screen.queryByText('Verify safety number')).toBeNull();
  },
);

test('dismissing during pending onCompare clears the compare lock so reopening fetches fresh codes and ignores the stale compare', async () => {
  let resolveFirst!: (result: IdentityComparison) => void;
  let resolveSecond!: (result: IdentityComparison) => void;
  props.onCompare
    .mockImplementationOnce(() => new Promise<IdentityComparison>((resolve) => { resolveFirst = resolve; }))
    .mockImplementationOnce(() => new Promise<IdentityComparison>((resolve) => { resolveSecond = resolve; }));

  const { rerender } = render(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  expect(props.onCompare).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Not now' })).toBeEnabled();

  await tap('Not now');
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        isRequired={false}
        hasHeld={false}
        contactName="Alice"
        open={false}
        onOpenChange={jest.fn()}
      />,
    );
  });
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        isRequired={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
  });
  expect(props.onCompare).toHaveBeenCalledTimes(2);

  // Stale first compare settling must neither display stale codes nor clear the second compare's loading state.
  await act(async () => {
    resolveFirst({
      peer: 'peer',
      fingerprint: 'stale-peer',
      safetyNumber: OTHER_SAFETY_NUMBER,
      qrPayload: OTHER_QR_PAYLOAD,
      revision: 0,
      heldIds: [],
    });
  });
  expect(screen.queryByText('99999')).toBeNull();
  expect(screen.getByText('Loading safety number…')).toBeTruthy();

  await act(async () => {
    resolveSecond({
      peer: 'peer',
      fingerprint: 'fresh-peer',
      safetyNumber: SAMPLE_SAFETY_NUMBER,
      qrPayload: SAMPLE_QR_PAYLOAD,
      revision: 1,
      heldIds: [],
    });
  });
  expect(screen.getByText('01234')).toBeTruthy();
  expect(screen.getByText('90123')).toBeTruthy();
});

test('opening the modal while onCancelHeld is pending waits for cancelHeld to settle then runs onCompare and shows the symmetric safety number', async () => {
  let resolveCancelHeld!: () => void;
  const onCancelHeld = jest.fn(() => new Promise<void>((resolve) => { resolveCancelHeld = resolve; }));
  props.onCompare.mockResolvedValueOnce({ ...comparison, heldIds: [] });

  const { rerender } = render(
    <IdentityReview
      {...props}
      contactName="Alice"
      open={false}
      onOpenChange={jest.fn()}
      onCancelHeld={onCancelHeld}
    />,
  );

  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Cancel held messages' })); });
  expect(onCancelHeld).toHaveBeenCalledTimes(1);
  expect(props.onCompare).not.toHaveBeenCalled();

  act(() => {
    rerender(
      <IdentityReview
        {...props}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
        onCancelHeld={onCancelHeld}
      />,
    );
  });

  expect(props.onCompare).not.toHaveBeenCalled();
  expect(screen.getByText('Loading safety number…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();

  await act(async () => { resolveCancelHeld(); });
  expect(props.onCompare).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Safety number with Alice')).toBeTruthy();
  expect(screen.getByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`)).toBeTruthy();
});

test('late onMismatch settlement after session changes does not surface a stale mismatchNotice', async () => {
  let resolveMismatch!: () => void;
  props.onCompare.mockResolvedValueOnce({ ...comparison, heldIds: [] });
  props.onMismatch.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveMismatch = resolve; }));

  const { rerender, toJSON } = render(
    <IdentityReview
      {...props}
      isRequired={false}
      isVerified={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  await screen.findByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`);
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Numbers don’t match' })); });
  expect(props.onMismatch).toHaveBeenCalledTimes(1);

  // Parent closes/resets the modal while onMismatch is still in flight.
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        isRequired={false}
        isVerified={false}
        hasHeld={false}
        contactName="Alice"
        open={false}
        onOpenChange={jest.fn()}
      />,
    );
  });

  await act(async () => { resolveMismatch(); });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toJSON()).toBeNull();
});

test('inline fallback error card renders a Dismiss button when banner disappears so errors are never stranded', async () => {
  const onCancelHeld = jest.fn().mockRejectedValueOnce(new Error('offline'));
  const { rerender, toJSON } = render(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={true}
      contactName="Alice"
      onCancelHeld={onCancelHeld}
    />,
  );
  await tap('Cancel held messages');
  const bannerAlert = screen.getByRole('alert');
  expect(bannerAlert).toHaveTextContent('Could not cancel held messages. Try again.');
  expect(bannerAlert.props.accessibilityLiveRegion).toBe('polite');

  rerender(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={false}
      contactName="Alice"
      onCancelHeld={onCancelHeld}
    />,
  );

  const fallbackAlert = screen.getByRole('alert');
  expect(fallbackAlert).toHaveTextContent('Could not cancel held messages. Try again.');
  expect(fallbackAlert.props.accessibilityLiveRegion).toBe('polite');
  expect(screen.queryByRole('button', { name: 'Verify safety number' })).toBeNull();
  await tap('Dismiss');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toJSON()).toBeNull();
});

test('opening the modal while onCancelHeld is pending preserves the cancelHeld error when deferred compare runs', async () => {
  let rejectCancelHeld!: (error: Error) => void;
  let resolveCompare!: (result: IdentityComparison) => void;
  const onCancelHeld = jest.fn(() => new Promise<void>((_, reject) => { rejectCancelHeld = reject; }));
  props.onCompare.mockImplementationOnce(
    () => new Promise<IdentityComparison>((resolve) => { resolveCompare = resolve; }),
  );

  const { rerender } = render(
    <IdentityReview
      {...props}
      contactName="Alice"
      open={false}
      onOpenChange={jest.fn()}
      onCancelHeld={onCancelHeld}
    />,
  );

  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Cancel held messages' })); });
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
        onCancelHeld={onCancelHeld}
      />,
    );
  });

  // Cancel held fails while modal is open; deferred compare starts but must not wipe the cancelHeld alert.
  await act(async () => { rejectCancelHeld(new Error('offline')); });
  expect(props.onCompare).toHaveBeenCalledTimes(1);
  const loadingAlert = screen.getByRole('alert');
  expect(loadingAlert).toHaveTextContent('Could not cancel held messages. Try again.');
  expect(loadingAlert.props.accessibilityLiveRegion).toBe('polite');

  await act(async () => { resolveCompare(comparison); });
  expect(screen.getByText('Safety number with Alice')).toBeTruthy();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not cancel held messages. Try again.');
});

test('dismissing the modal while onCancelHeld is pending still shows the cancelHeld error on the banner', async () => {
  let rejectCancelHeld!: (error: Error) => void;
  const onCancelHeld = jest.fn(() => new Promise<void>((_, reject) => { rejectCancelHeld = reject; }));
  const onOpenChange = jest.fn();

  const { rerender } = render(
    <IdentityReview
      {...props}
      contactName="Alice"
      open={false}
      onOpenChange={onOpenChange}
      onCancelHeld={onCancelHeld}
    />,
  );

  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Cancel held messages' })); });
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        contactName="Alice"
        open={true}
        onOpenChange={onOpenChange}
        onCancelHeld={onCancelHeld}
      />,
    );
  });

  // User dismisses modal while cancelHeld is still in flight.
  await tap('Not now');
  act(() => {
    rerender(
      <IdentityReview
        {...props}
        contactName="Alice"
        open={false}
        onOpenChange={onOpenChange}
        onCancelHeld={onCancelHeld}
      />,
    );
  });

  await act(async () => { rejectCancelHeld(new Error('offline')); });
  const bannerAlert = screen.getByRole('alert');
  expect(bannerAlert).toHaveTextContent('Could not cancel held messages. Try again.');
  expect(bannerAlert.props.accessibilityLiveRegion).toBe('polite');
});

test('late onMatch rejection after modal session closes stays suppressed', async () => {
  let rejectMatch!: (error: Error) => void;
  props.onCompare.mockResolvedValueOnce({ ...comparison, heldIds: [] });
  props.onMatch.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectMatch = reject; }));

  const { rerender } = render(
    <IdentityReview
      {...props}
      isRequired={false}
      hasHeld={false}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  await screen.findByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`);
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Mark as verified' })); });

  act(() => {
    rerender(
      <IdentityReview
        {...props}
        isRequired={false}
        hasHeld={false}
        contactName="Alice"
        open={false}
        onOpenChange={jest.fn()}
      />,
    );
  });

  await act(async () => { rejectMatch(new Error('stale')); });
  expect(screen.queryByRole('alert')).toBeNull();
});

test('verification modal shows vertical scroll indicator, applies horizontal safe-area insets, and labels the modal card', async () => {
  const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 20, bottom: 12, left: 32, right: 24 });

  render(
    <IdentityReview
      {...props}
      contactName="Alice"
      open={true}
      onOpenChange={jest.fn()}
    />,
  );
  await screen.findByLabelText(`Safety number with Alice: ${spoken(SAMPLE_SAFETY_NUMBER)}`);

  const modalCard = screen.UNSAFE_getByProps({ 'aria-label': 'Verify safety number' });
  expect(modalCard).toBeTruthy();

  const scrollView = modalCard.parent!;
  expect(scrollView.props.showsVerticalScrollIndicator).toBe(true);
  const contentStyle = flatStyle(scrollView.props.contentContainerStyle);
  expect(contentStyle.paddingLeft).toBe(48);
  expect(contentStyle.paddingRight).toBe(40);
});

test('verification modal loading indicator respects reduced motion and hides decorative spinner from assistive tech', async () => {
  const host = jest.requireMock<Record<string, unknown>>('react-native');
  const originalAccessibilityInfo = host.AccessibilityInfo;
  const isReduceMotionEnabled = jest.fn(async () => false);
  const addEventListener = jest.fn(() => ({ remove: jest.fn() }));
  host.AccessibilityInfo = { isReduceMotionEnabled, addEventListener };

  try {
    props.onCompare.mockImplementation(() => new Promise<IdentityComparison>(() => {}));

    const normal = render(
      <IdentityReview
        {...props}
        isRequired={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await act(async () => {});
    const spinner = screen.UNSAFE_getByType(RN.ActivityIndicator);
    expect(spinner.props['aria-hidden']).toBe(true);
    expect(spinner.props.accessible).toBe(false);
    normal.unmount();

    isReduceMotionEnabled.mockResolvedValue(true);
    render(
      <IdentityReview
        {...props}
        isRequired={false}
        hasHeld={false}
        contactName="Alice"
        open={true}
        onOpenChange={jest.fn()}
      />,
    );
    await act(async () => {});
    expect(screen.UNSAFE_queryByType(RN.ActivityIndicator)).toBeNull();
    const staticIndicator = screen.UNSAFE_getByProps({ name: 'time-outline' });
    expect(staticIndicator.props['aria-hidden']).toBe(true);
    expect(staticIndicator.props.accessible).toBe(false);
  } finally {
    if (originalAccessibilityInfo === undefined) {
      delete host.AccessibilityInfo;
    } else {
      host.AccessibilityInfo = originalAccessibilityInfo;
    }
  }
});

test.each<ThemeMode>(['light', 'dark'])('IdentityReview banner and modal respect Lucid %s palette', async (mode) => {
  const colors = palettes[mode];
  render(
    <ThemeContext.Provider value={mode}>
      <IdentityReview {...props} contactName="Alice" />
    </ThemeContext.Provider>,
  );
  const bannerTitleStyle = flatStyle(
    screen.getByText(/Privacy check recommended/i).props.style,
  );
  expect(bannerTitleStyle.color).toBe(colors.onSurface);

  await tap('Verify safety number');
  const modalTitleStyle = flatStyle(screen.getByRole('header').props.style);
  expect(modalTitleStyle.color).toBe(colors.onSurface);
});

test.each([
  ['optional unverified', false],
  ['already verified', true],
] as const)('renders nothing inline when verification is %s and nothing is held', (_label, isVerified) => {
  const { toJSON } = render(
    <IdentityReview {...props} isRequired={false} isVerified={isVerified} hasHeld={false} />,
  );
  expect(toJSON()).toBeNull();
  expect(props.onCompare).not.toHaveBeenCalled();
});

test('shows an actionable warning banner with Verify safety number CTA when verification is required without held sends', () => {
  render(<IdentityReview {...props} isRequired={true} hasHeld={false} />);
  expect(screen.getByText(/Privacy check recommended/i)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Verify safety number' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel held messages' })).toBeNull();
  expect(screen.UNSAFE_queryAllByProps({ name: 'shield-outline' }).length +
    screen.UNSAFE_queryAllByProps({ name: 'alert-circle-outline' }).length +
    screen.UNSAFE_queryAllByProps({ name: 'shield' }).length).toBeGreaterThan(0);
});

test('a held send can be cancelled without fetching a replacement code', async () => {
  const onCancelHeld = jest.fn(); render(<IdentityReview {...props} onCancelHeld={onCancelHeld} />);
  await tap('Cancel held messages');
  expect(onCancelHeld).toHaveBeenCalledTimes(1); expect(props.onCompare).not.toHaveBeenCalled();
  expect(props.onMatch).not.toHaveBeenCalled();
});

describe('SafetyNumber', () => {
  const twelveDecimalGroups =
    '01234 56789 12345 67890 23456 78901 34567 89012 45678 90123 56789 01234';

  test('stays backward-compatible when label is omitted', () => {
    render(<SafetyNumber value="01234 56789" />);
    expect(screen.getByLabelText('Safety number 01234, 56789')).toBeTruthy();
    expect(screen.getByText('01234')).toBeTruthy();
    expect(screen.getByText('56789')).toBeTruthy();
  });

  test('renders label and spaces out digits in accessibilityLabel', () => {
    render(<SafetyNumber label="Safety number with Alice" value="01234 56789" />);
    expect(screen.getByText('Safety number with Alice')).toBeTruthy();
    expect(
      screen.getByLabelText('Safety number with Alice: 0 1 2 3 4, 5 6 7 8 9'),
    ).toBeTruthy();
  });

  test('renders label above fallback copy when value is missing', () => {
    render(<SafetyNumber label="Safety number with Alice" />);
    expect(screen.getByText('Safety number with Alice')).toBeTruthy();
    expect(screen.getByText(/Not known yet/i)).toBeTruthy();
  });

  test.each<ThemeMode>(['light', 'dark'])('uses Lucid %s theme tokens, fonts, LTR direction, tabular-nums, and white QR quiet zone', (mode) => {
    render(
      <ThemeContext.Provider value={mode}>
        <SafetyNumber
          label="Safety number with Alice"
          value={twelveDecimalGroups}
          qrValue={SAMPLE_QR_PAYLOAD}
          qrAccessibilityLabel="Safety number QR code for Alice"
        />
      </ThemeContext.Provider>,
    );
    const colors = palettes[mode];
    const card = screen.getByTestId('safety-number-card');
    const cardStyle = flatStyle(card.props.style);
    expect(cardStyle.backgroundColor).toBe(colors.surfaceContainerHigh);
    expect(cardStyle.borderColor).toBe(colors.outlineVariant);
    expect(cardStyle.borderWidth).toBeGreaterThan(0);

    const headingStyle = flatStyle(screen.getByText('Safety number with Alice').props.style);
    expect(headingStyle.fontFamily).toBe(LucidFonts.interSemiBold);
    expect(headingStyle.color).toBe(colors.onSurfaceVariant);

    // Privacy-preserving QR rendered with explicit pure white quiet zone in both themes.
    const qrFrame = screen.getByRole('image', { name: 'Safety number QR code for Alice' });
    const qrFrameStyle = flatStyle(qrFrame.props.style);
    expect(qrFrameStyle.backgroundColor).toBe(colors.qrBackground);
    expect(qrFrameStyle.backgroundColor).toBe('#ffffff');
    const qr = screen.UNSAFE_getByType(QRCode).props;
    expect(qr.value).toBe(SAMPLE_QR_PAYLOAD);
    expect(qr.ecl).toBe('M');
    expect(qr.backgroundColor).toBe('#ffffff');
    expect(qr.color).toBe('#000000');
    expect(Number(qrFrameStyle.padding) - Number(qrFrameStyle.borderRadius) * (1 - Math.SQRT1_2))
      .toBeGreaterThanOrEqual((4 * qr.size) / 21);

    // Forced LTR + monospace + tabular-nums on grid, rows, and digit groups.
    const gridStyle = flatStyle(screen.getByTestId('safety-number-grid').props.style);
    expect(gridStyle.direction).toBe('ltr');
    const rowStyle = flatStyle(screen.getByTestId('safety-number-row-0').props.style);
    expect(rowStyle.direction).toBe('ltr');
    expect(rowStyle.flexWrap).toBe('nowrap');

    const firstGroup = screen.getAllByText('01234')[0];
    const groupStyle = flatStyle(firstGroup.props.style);
    expect(groupStyle.color).toBe(colors.primary);
    expect(groupStyle.fontVariant).toEqual(['tabular-nums']);
    expect(groupStyle.writingDirection).toBe('ltr');
    expect(groupStyle.fontFamily).toMatch(/Menlo|monospace/);
  });

  test.each([
    { label: 'standard 390@1x', width: 390, height: 844, fontScale: 1, expectedFontSize: 18 },
    { label: 'narrow 320@1x', width: 320, height: 568, fontScale: 1, expectedFontSize: 16 },
    { label: 'narrow large-text 320@2x', width: 320, height: 568, fontScale: 2, expectedFontSize: 13 },
    { label: 'wide large-text 800@2x', width: 800, height: 480, fontScale: 2, expectedFontSize: 13 },
  ])('enforces a consistent 4 rows x 3 columns grid on $label without wrapping or changing columns', ({ width, height, fontScale, expectedFontSize }) => {
    const host = jest.requireMock<typeof import('react-native')>('react-native');
    jest.spyOn(host, 'useWindowDimensions').mockReturnValue({ width, height, scale: 2, fontScale });
    render(<SafetyNumber label="Safety number with Alice" value={twelveDecimalGroups} />);

    expect(SAFETY_NUMBER_COLUMNS).toBe(3);
    for (let r = 0; r < 4; r++) {
      const row = screen.getByTestId(`safety-number-row-${r}`);
      expect(row.props.children).toHaveLength(3);
      expect(flatStyle(row.props.style).flexWrap).toBe('nowrap');
    }
    expect(screen.queryByTestId('safety-number-row-4')).toBeNull();

    const firstGroupStyle = flatStyle(screen.getAllByText('01234')[0].props.style);
    expect(firstGroupStyle.fontSize).toBe(expectedFontSize);
  });
});

describe('ChatHeader identity shield', () => {
  const baseHeaderProps = {
    profilePicture: 1,
    chatPartnerName: 'Alice',
    username: 'alice',
    onBack: jest.fn(),
    onOpenProfile: jest.fn(),
  };

  test('omits the shield button when identityStatus or onPressIdentity is not provided', () => {
    const { rerender } = render(<ChatHeader {...baseHeaderProps} />);
    expect(screen.queryByRole('button', { name: /safety number|verified|unverified/i })).toBeNull();

    rerender(<ChatHeader {...baseHeaderProps} identityStatus="verified" />);
    expect(screen.queryByRole('button', { name: /safety number|verified|unverified/i })).toBeNull();

    rerender(<ChatHeader {...baseHeaderProps} onPressIdentity={jest.fn()} />);
    expect(screen.queryByRole('button', { name: /safety number|verified|unverified/i })).toBeNull();
  });

  test.each([
    ['verified', /verified/i, 'shield-checkmark'],
    ['unverified', /unverified/i, 'shield-outline'],
    ['required', /required/i, 'shield'],
  ] as const)('renders an accessible %s shield button with 44x44 minimum hit target', (status, labelPattern, expectedIcon) => {
    const onPressIdentity = jest.fn();
    render(
      <ChatHeader
        {...baseHeaderProps}
        identityStatus={status}
        onPressIdentity={onPressIdentity}
      />,
    );

    const shieldButton = screen.getByRole('button', { name: labelPattern });
    const buttonStyle = flatStyle(shieldButton.props.style);
    expect(Number(buttonStyle.minWidth)).toBeGreaterThanOrEqual(44);
    expect(Number(buttonStyle.minHeight)).toBeGreaterThanOrEqual(44);
    expect(screen.UNSAFE_queryAllByProps({ name: expectedIcon }).length).toBeGreaterThan(0);

    fireEvent.press(shieldButton);
    expect(onPressIdentity).toHaveBeenCalledTimes(1);
  });

  test.each<ThemeMode>(['light', 'dark'])('uses Lucid %s palette colors for shield statuses', (mode) => {
    const colors = palettes[mode];
    const { rerender } = render(
      <ThemeContext.Provider value={mode}>
        <ChatHeader {...baseHeaderProps} identityStatus="verified" onPressIdentity={jest.fn()} />
      </ThemeContext.Provider>,
    );
    expect(screen.UNSAFE_getByProps({ name: 'shield-checkmark' }).props.color).toBe(colors.tertiaryText);

    rerender(
      <ThemeContext.Provider value={mode}>
        <ChatHeader {...baseHeaderProps} identityStatus="unverified" onPressIdentity={jest.fn()} />
      </ThemeContext.Provider>,
    );
    expect(screen.UNSAFE_getByProps({ name: 'shield-outline' }).props.color).toBe(colors.onSurfaceVariant);

    rerender(
      <ThemeContext.Provider value={mode}>
        <ChatHeader {...baseHeaderProps} identityStatus="required" onPressIdentity={jest.fn()} />
      </ThemeContext.Provider>,
    );
    expect(screen.UNSAFE_getByProps({ name: 'shield' }).props.color).toBe(colors.errorText);
  });

  test('uses minHeight with vertical padding and horizontal safe-area insets instead of a fixed height', () => {
    const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
    jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 20, bottom: 0, left: 24, right: 16 });
    const { toJSON } = render(
      <ChatHeader
        {...baseHeaderProps}
        topInset={20}
        identityStatus="verified"
        onPressIdentity={jest.fn()}
      />,
    );
    const root = toJSON() as { props: { style: unknown }; children: Array<{ props: { style: unknown } }> };
    const containerStyle = flatStyle(root.props.style);
    expect(containerStyle.height).toBeUndefined();
    expect(containerStyle.minHeight).toBe(80);
    expect(containerStyle.paddingTop).toBe(20);
    expect(containerStyle.paddingLeft).toBe(24);
    expect(containerStyle.paddingRight).toBe(16);

    const innerStyle = flatStyle(root.children[0].props.style);
    expect(innerStyle.paddingVertical).toBe(8);
  });

  test('ellipsizes both display name and @username on a single line and meets 44pt hit targets on back and profile buttons', () => {
    render(
      <ChatHeader
        {...baseHeaderProps}
        chatPartnerName="Very Long Display Name That Scales At 2x"
        username="verylongusernamethatscalesat2x"
        identityStatus="unverified"
        onPressIdentity={jest.fn()}
      />,
    );

    const nameNode = screen.getByText('Very Long Display Name That Scales At 2x');
    expect(nameNode.props.numberOfLines).toBe(1);
    expect(nameNode.props.ellipsizeMode).toBe('tail');

    const usernameNode = screen.getByText('@verylongusernamethatscalesat2x');
    expect(usernameNode.props.numberOfLines).toBe(1);
    expect(usernameNode.props.ellipsizeMode).toBe('tail');

    const backButton = screen.getByRole('button', { name: 'Back to chats' });
    const backStyle = flatStyle(backButton.props.style);
    expect(Number(backStyle.minWidth)).toBeGreaterThanOrEqual(44);
    expect(Number(backStyle.minHeight)).toBeGreaterThanOrEqual(44);

    const profileButton = screen.getByRole('button', { name: /View profile for/i });
    const profileStyle = flatStyle(profileButton.props.style);
    expect(Number(profileStyle.minHeight)).toBeGreaterThanOrEqual(44);
  });

  test('hides all decorative Ionicons in ChatHeader from the accessibility tree', () => {
    const { Ionicons } = jest.requireMock<typeof import('@expo/vector-icons')>('@expo/vector-icons');
    render(
      <ChatHeader
        {...baseHeaderProps}
        identityStatus="required"
        onPressIdentity={jest.fn()}
      />,
    );
    const icons = screen.UNSAFE_getAllByType(Ionicons);
    expect(icons.length).toBeGreaterThanOrEqual(2);
    for (const icon of icons) {
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.accessibilityElementsHidden).toBe(true);
      expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(icon.props['aria-hidden']).toBe(true);
    }
  });

  test('gives required identity status a distinct non-color alert indicator alongside the shield', () => {
    const { rerender } = render(
      <ChatHeader {...baseHeaderProps} identityStatus="verified" onPressIdentity={jest.fn()} />,
    );
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(0);

    rerender(<ChatHeader {...baseHeaderProps} identityStatus="unverified" onPressIdentity={jest.fn()} />);
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' })).toHaveLength(0);

    rerender(<ChatHeader {...baseHeaderProps} identityStatus="required" onPressIdentity={jest.fn()} />);
    expect(screen.UNSAFE_queryAllByProps({ name: 'shield' }).length).toBeGreaterThan(0);
    expect(screen.UNSAFE_queryAllByProps({ name: 'alert-circle' }).length).toBeGreaterThan(0);
  });
});
