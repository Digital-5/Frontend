import '../test/chatHost';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import { IdentityReview } from '../src/components/IdentityReview';
import SafetyNumber from '../src/components/SafetyNumber';
import ChatHeader from '../src/components/ChatHeader';
import { ScreenPrivacy } from '../src/components/ScreenPrivacy';
import type { IdentityComparison } from '../src/service/Messenger';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import LucidFonts from '../src/theme/lucidFonts';
import { ThemeContext } from '../src/theme/useTheme';

const flatStyle = (style: unknown): Record<string, unknown> =>
  [style].flat(Infinity).reduce<Record<string, unknown>>(
    (acc, item) => (item && typeof item === 'object' ? { ...acc, ...(item as Record<string, unknown>) } : acc),
    {},
  );

const comparison: IdentityComparison = { peer: 'peer', fingerprint: 'peer-code', ownFingerprint: 'my-code', revision: 0, heldIds: ['id1'] };
const tap = (s: string) => act(async () => { fireEvent.press(screen.getByText(s)); });
const props = { isRequired: true, isVerified: false, hasHeld: true,
  onCancelHeld: jest.fn(), onCompare: jest.fn(), onMatch: jest.fn(), onMismatch: jest.fn() };
beforeEach(() => { jest.clearAllMocks(); props.onCompare.mockResolvedValue(comparison); });
afterEach(() => { jest.restoreAllMocks(); });

const hasClippedMaxHeight = (node: unknown): boolean => {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(hasClippedMaxHeight);
  const el = node as { props?: { style?: unknown }; children?: unknown };
  const style = flatStyle(el.props?.style);
  if (typeof style.maxHeight === 'number') return true;
  return hasClippedMaxHeight(el.children);
};

test('shows both codes in a full modal without clipping and only explicit match releases held text', async () => {
  const { toJSON } = render(<IdentityReview {...props} contactName="Alice" />);
  expect(screen.getByText(/hasn’t been sent/i)).toBeTruthy();
  await tap('Compare security codes');

  expect(screen.UNSAFE_getByProps({ accessibilityViewIsModal: true })).toBeTruthy();
  expect(hasClippedMaxHeight(toJSON())).toBe(false);
  expect(screen.getByText('Your safety number')).toBeTruthy();
  expect(screen.getByText('Alice’s safety number')).toBeTruthy();
  expect(screen.getByLabelText('Your safety number: m y - c o d e')).toBeTruthy();
  expect(screen.getByLabelText('Alice’s safety number: p e e r - c o d e')).toBeTruthy();
  expect(props.onMatch).not.toHaveBeenCalled();

  await tap('Codes match — send 1 held message');
  expect(props.onMatch).toHaveBeenCalledWith(comparison);
  expect(screen.queryByText('Your safety number')).toBeNull();
});

test('falls back to Contact safety number when contactName is omitted and pluralizes held count', async () => {
  const multiHeld = { ...comparison, heldIds: ['id1', 'id2'] };
  props.onCompare.mockResolvedValue(multiHeld);
  render(<IdentityReview {...props} />);
  await tap('Compare security codes');

  expect(screen.getByText('Contact safety number')).toBeTruthy();
  expect(screen.getByLabelText('Contact safety number: p e e r - c o d e')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Codes match — send 2 held messages' })).toBeTruthy();
});

test('controlled open displays optional comparison modal with verify/unheld mismatch labels and Not now closes without verifying', async () => {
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
  expect(screen.queryByText('Your safety number')).toBeNull();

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
  expect(screen.getByText('Your safety number')).toBeTruthy();
  expect(screen.getByText('Alice’s safety number')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Codes match — verify' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Codes don’t match' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Codes don’t match — cancel' })).toBeNull();

  await tap('Not now');
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(props.onMismatch).not.toHaveBeenCalled();
});

test('VoiceOver accessibilityEscape closes an uncontrolled comparison modal without verifying', async () => {
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Compare security codes');
  const ownCard = screen.getByLabelText('Your safety number: m y - c o d e');
  act(() => { fireEvent(ownCard, 'accessibilityEscape'); });
  expect(screen.queryByText('Your safety number')).toBeNull();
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
  const card = await screen.findByLabelText('Your safety number: m y - c o d e');
  act(() => { fireEvent(card, 'accessibilityEscape'); });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(props.onMismatch).not.toHaveBeenCalled();
});

test('comparison modal uses PrivacyModal so ScreenPrivacy covers it when covered', async () => {
  render(
    <ScreenPrivacy covered={true}>
      <IdentityReview {...props} contactName="Alice" />
    </ScreenPrivacy>,
  );
  await tap('Compare security codes');
  // One cover on ScreenPrivacy root and one inside PrivacyModal.
  expect(screen.getAllByTestId('privacy-cover')).toHaveLength(2);
});

test('mismatch cancels held sends, closes modal, shows alert confirmation with guidance, and can be dismissed', async () => {
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Compare security codes');
  await tap('Codes don’t match — cancel');

  expect(props.onMismatch).toHaveBeenCalledWith(comparison);
  expect(props.onMatch).not.toHaveBeenCalled();
  expect(screen.queryByText('Your safety number')).toBeNull();

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/held message.*cancelled/i);
  expect(alert).toHaveTextContent(/reach out another way before sending/i);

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
  await screen.findByLabelText('Your safety number: m y - c o d e');
  await tap('Codes don’t match');

  expect(props.onMismatch).toHaveBeenCalledWith({ ...comparison, heldIds: [] });
  expect(screen.queryByText('Your safety number')).toBeNull();

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/unverified/i);
  expect(alert).toHaveTextContent(/reach out another way before sending/i);

  await tap('Dismiss');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(toJSON()).toBeNull();
});

test('locks actions while busy and shows alert feedback without retaining stale codes on failure', async () => {
  let rejectMatch!: (error: Error) => void;
  props.onMatch.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectMatch = reject; }));

  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Compare security codes');

  const matchBtn = screen.getByRole('button', { name: 'Codes match — send 1 held message' });
  act(() => { fireEvent.press(matchBtn); });
  expect(screen.getByRole('button', { name: 'Codes match — send 1 held message', busy: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Codes don’t match — cancel' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled();

  // Repeated taps and escape during in-flight verification do not fire duplicate calls or close mid-flight.
  act(() => { fireEvent.press(screen.getByRole('button', { name: 'Codes match — send 1 held message' })); });
  act(() => { fireEvent(screen.getByLabelText('Your safety number: m y - c o d e'), 'accessibilityEscape'); });
  expect(props.onMatch).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Your safety number')).toBeTruthy();

  await act(async () => { rejectMatch(new Error('code changed')); });
  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/Could not complete the check/i);
  // Stale codes must be cleared so the user cannot confirm an outdated snapshot.
  expect(screen.queryByText('Your safety number')).toBeNull();
  const retryButton = screen.getByRole('button', { name: 'Try again' });
  expect(retryButton).toBeEnabled();
  await tap('Try again');
  expect(props.onCompare).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Your safety number')).toBeTruthy();
});

test('failed mismatch shows error alert instead of mismatch confirmation', async () => {
  props.onMismatch.mockRejectedValueOnce(new Error('stale'));
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Compare security codes');
  await tap('Codes don’t match — cancel');

  const alert = screen.getByRole('alert');
  expect(alert).toHaveTextContent(/Could not complete the check/i);
  expect(alert).not.toHaveTextContent(/reach out another way/i);
  expect(screen.queryByText('Your safety number')).toBeNull();
});

test('failed compare from inline banner renders alert inline without opening the modal', async () => {
  props.onCompare.mockRejectedValueOnce(new Error('offline'));
  render(<IdentityReview {...props} contactName="Alice" />);
  await tap('Compare security codes');

  expect(screen.getByRole('alert')).toHaveTextContent(/Could not complete the check/i);
  expect(screen.queryByText('Your safety number')).toBeNull();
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
  expect(screen.getByLabelText('Your safety number: m y - c o d e')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

test.each<ThemeMode>(['light', 'dark'])('IdentityReview banner and modal respect Lucid %s palette', async (mode) => {
  const colors = palettes[mode];
  render(
    <ThemeContext.Provider value={mode}>
      <IdentityReview {...props} contactName="Alice" />
    </ThemeContext.Provider>,
  );
  const bannerTitleStyle = flatStyle(
    screen.getByText(/Check this contact’s security code before sending/i).props.style,
  );
  expect(bannerTitleStyle.color).toBe(colors.onSurface);

  await tap('Compare security codes');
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

test('shows a Lucid warning banner with Compare CTA when verification is required without held sends', () => {
  render(<IdentityReview {...props} isRequired={true} hasHeld={false} />);
  expect(screen.getByText(/check .*security code before sending/i)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Compare security codes' })).toBeTruthy();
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
  const twelveGroups = '1a2b3 4c5d6 7e8f9 0a1b2 3c4d5 6e7f8 9a0b1 2c3d4 5e6f7 8a9b0 c1d2e f3a4b';

  test('stays backward-compatible when label is omitted', () => {
    render(<SafetyNumber value="1a2b3 4c5d6" />);
    expect(screen.getByLabelText('Safety number 1a2b3, 4c5d6')).toBeTruthy();
    expect(screen.getByText('1a2b3')).toBeTruthy();
    expect(screen.getByText('4c5d6')).toBeTruthy();
  });

  test('renders owner label and spaces out characters in accessibilityLabel', () => {
    render(<SafetyNumber label="Alice’s safety number" value="deadb beef0" />);
    expect(screen.getByText('Alice’s safety number')).toBeTruthy();
    expect(
      screen.getByLabelText('Alice’s safety number: d e a d b, b e e f 0'),
    ).toBeTruthy();
  });

  test('renders owner label above fallback copy when value is missing', () => {
    render(<SafetyNumber label="Your safety number" />);
    expect(screen.getByText('Your safety number')).toBeTruthy();
    expect(screen.getByText(/Not known yet/i)).toBeTruthy();
  });

  test.each<ThemeMode>(['light', 'dark'])('uses Lucid %s theme tokens and fonts', (mode) => {
    render(
      <ThemeContext.Provider value={mode}>
        <SafetyNumber label="Your safety number" value={twelveGroups} />
      </ThemeContext.Provider>,
    );
    const colors = palettes[mode];
    const card = screen.getByLabelText(/^Your safety number:/);
    const cardStyle = flatStyle(card.props.style);
    expect(cardStyle.backgroundColor).toBe(colors.surfaceContainerHigh);
    expect(cardStyle.borderColor).toBe(colors.outlineVariant);
    expect(cardStyle.borderWidth).toBeGreaterThan(0);

    const headingStyle = flatStyle(screen.getByText('Your safety number').props.style);
    expect(headingStyle.fontFamily).toBe(LucidFonts.interSemiBold);
    expect(headingStyle.color).toBe(colors.onSurfaceVariant);

    const groupStyle = flatStyle(screen.getByText('1a2b3').props.style);
    expect(groupStyle.color).toBe(colors.primary);
  });

  test('adjusts font size on narrow (320px) and large-text screens without clipping groups', () => {
    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 390, height: 844, scale: 2, fontScale: 1 });
    const { unmount } = render(<SafetyNumber label="Your safety number" value={twelveGroups} />);
    const normalGroup = flatStyle(screen.getByText('1a2b3').props.style);
    expect(normalGroup.fontSize).toBe(16);
    expect(screen.getByText('1a2b3').parent?.props.children).toHaveLength(4);
    unmount();

    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 1 });
    const narrow = render(<SafetyNumber label="Your safety number" value={twelveGroups} />);
    const narrowGroup = flatStyle(screen.getByText('1a2b3').props.style);
    expect(Number(narrowGroup.fontSize)).toBeLessThan(Number(normalGroup.fontSize));
    expect(screen.getByText('1a2b3').parent?.props.children).toHaveLength(4);
    narrow.unmount();

    jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
    render(<SafetyNumber label="Your safety number" value={twelveGroups} />);
    const largeTextGroup = flatStyle(screen.getByText('1a2b3').props.style);
    expect(Number(largeTextGroup.fontSize)).toBeLessThanOrEqual(Number(narrowGroup.fontSize));
    expect(screen.getByText('1a2b3').parent?.props.children).toHaveLength(2);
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
    expect(screen.queryByRole('button', { name: /security code|verified|unverified/i })).toBeNull();

    rerender(<ChatHeader {...baseHeaderProps} identityStatus="verified" />);
    expect(screen.queryByRole('button', { name: /security code|verified|unverified/i })).toBeNull();

    rerender(<ChatHeader {...baseHeaderProps} onPressIdentity={jest.fn()} />);
    expect(screen.queryByRole('button', { name: /security code|verified|unverified/i })).toBeNull();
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
});
