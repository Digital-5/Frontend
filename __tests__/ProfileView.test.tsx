import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import * as Clipboard from 'expo-clipboard';
import QRCode from 'react-native-qrcode-svg';
import { encodeContactQr } from '../src/service/contactQr';
import { PROFILE_LIMITS } from '../src/service/Messenger';
import { palettes, type ThemeMode } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';
import { countGraphemes, INPUT_WARNING_COLORS } from '../src/views/profileInputLimit';

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('../src/service/Messenger', () => ({ PROFILE_LIMITS: { displayName: 60, status: 140 } }));
const { default: ProfileView } = jest.requireActual<typeof import('../src/views/ProfileView')>('../src/views/ProfileView');

const account = { userId: 'fixture', username: 'fixture' };
const profile = { displayName: 'Test display name', status: 'Reading\non the train' };
const props = {
  account, profile, avatar: 1, onBack: jest.fn(), onMoveToNewPhone: jest.fn(), onSave: jest.fn(),
};
const button = (name: string) => screen.getByRole('button', { name });
const flatStyle = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

const hexToRgb = (hex: string): number[] => {
  if (!/^#[\da-f]{6}$/i.test(hex)) throw new Error(`Expected six-digit hex color, got ${hex}`);
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
};
const relativeLuminance = (rgb: number[]) => rgb.reduce((sum, channel, i) => {
  const srgb = channel / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4);
}, 0);
const contrastRatio = (frontHex: string, backHex: string) => {
  const [dark, light] = [relativeLuminance(hexToRgb(frontHex)), relativeLuminance(hexToRgb(backHex))].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

test('Edit profile is the only editing action, uses soft limits with static hints and below-input reserved rows, and cancel discards both fields', () => {
  render(<ProfileView {...props} profile={{ displayName: '', status: '' }} />);
  expect(screen.getByLabelText('Username @fixture')).toHaveProp('selectable', true);
  expect(screen.queryByText(/username is permanent/i)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add a status' })).toBeNull();
  fireEvent.press(button('Edit profile'));

  const displayName = screen.getByLabelText('Display name');
  const status = screen.getByLabelText('Status');
  expect(status).toHaveProp('multiline', true);
  expect(displayName.props.maxLength).toBeUndefined();
  expect(status.props.maxLength).toBeUndefined();
  expect(displayName).toHaveProp('accessibilityHint', `Maximum ${PROFILE_LIMITS.displayName} characters`);
  expect(status).toHaveProp('accessibilityHint', `Maximum ${PROFILE_LIMITS.status} characters`);
  expect(screen.getByText(/display name and status stay on this device/i)).toBeTruthy();

  // No permanent above-input "used / max" counters.
  expect(screen.queryByText(`0 / ${PROFILE_LIMITS.displayName}`)).toBeNull();
  expect(screen.queryByText(`0 / ${PROFILE_LIMITS.status}`)).toBeNull();

  // Supporting rows sit below each TextInput with minHeight >= 20 reserved to prevent layout shift.
  for (const [input, prefix] of [[displayName, 'display-name'], [status, 'status']] as const) {
    const row = screen.getByTestId(`${prefix}-supporting-row`);
    expect(flatStyle(row.props.style).minHeight).toBeGreaterThanOrEqual(20);
    const field = input.parent!;
    let rowBranch = row;
    while (rowBranch.parent && rowBranch.parent !== field) {
      rowBranch = rowBranch.parent;
    }
    expect(rowBranch.parent).toBe(field);
    expect(field.children.indexOf(input)).toBeGreaterThan(0);
    expect(field.children.indexOf(rowBranch)).toBeGreaterThan(field.children.indexOf(input));
    const counter = screen.getByTestId(`${prefix}-counter`, { includeHiddenElements: true });
    expect(flatStyle(counter.props.style).fontVariant).toEqual(['tabular-nums']);
    expect(counter.props.accessibilityLiveRegion).toBeUndefined();
    expect(counter.props['aria-live']).toBeUndefined();
    expect(counter.props['aria-hidden']).toBe(true);
    expect(counter.props.accessibilityElementsHidden).toBe(true);
  }

  fireEvent(status, 'focus');
  fireEvent.changeText(status, 'Draft');
  expect(screen.queryByText(`5 / ${PROFILE_LIMITS.status}`)).toBeNull();
  expect(screen.queryByText(/left/)).toBeNull();

  fireEvent.changeText(displayName, 'Discard this');
  fireEvent.press(button('Cancel'));
  expect(props.onSave).not.toHaveBeenCalled();

  fireEvent.press(button('Edit profile'));
  expect(screen.getByLabelText('Display name')).toHaveProp('autoFocus', true);
  expect(screen.getAllByDisplayValue('')).toHaveLength(2);
});

test('a failed save keeps the draft for retry, guards synchronous double-taps, and avoids dimming inputs or Cancel on fast local save', async () => {
  let finish!: () => void;
  props.onSave.mockRejectedValueOnce(new Error('Could not save'))
    .mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  render(<ProfileView {...props} />);
  expect(screen.getByText(profile.status)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Status:/ })).toBeNull();

  fireEvent.press(button('Edit profile'));
  expect(screen.getByDisplayValue(profile.status)).toBeOnTheScreen();
  fireEvent.changeText(screen.getByLabelText('Status'), '');

  await act(async () => { fireEvent.press(button('Save')); });
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  expect(screen.getByLabelText('Status')).toHaveProp('value', '');

  // Same-tick double-tap is blocked synchronously by savingRef before React re-renders.
  const saveButton = button('Save');
  fireEvent.press(saveButton);
  fireEvent.press(saveButton);
  expect(props.onSave).toHaveBeenCalledTimes(2);
  expect(props.onSave).toHaveBeenLastCalledWith({ displayName: profile.displayName, status: '' });

  expect(screen.getByRole('button', { name: 'Save', busy: true })).toBeDisabled();
  expect(button('Cancel')).toBeDisabled();
  // Cancel uses deferBusyFeedback so its text is not dimmed at 0ms on fast local saves.
  expect(flatStyle(screen.getByText('Cancel').props.style).color).toBe(palettes.dark.onSurface);
  // Inputs stay undimmed (editable not forced false) while edits during in-flight save are ignored.
  const statusInput = screen.getByLabelText('Status');
  const displayNameInput = screen.getByLabelText('Display name');
  expect(statusInput.props.editable).not.toBe(false);
  expect(displayNameInput.props.editable).not.toBe(false);
  fireEvent.changeText(statusInput, 'ignored while saving');
  expect(screen.getByLabelText('Status')).toHaveProp('value', '');

  // Cancel cannot close while a save is in flight.
  fireEvent.press(button('Cancel'));
  expect(screen.getByLabelText('Status')).toBeOnTheScreen();

  await act(async () => { finish(); });
  expect(button('Edit profile')).toBeEnabled();
});

test('Display name follows progressive disclosure (75% / <=15 left) and 4-state ladder (hidden -> muted -> amber <=6 -> red <0)', () => {
  render(<ProfileView {...props} profile={{ displayName: '', status: '' }} />);
  fireEvent.press(button('Edit profile'));
  const input = screen.getByLabelText('Display name');

  // 44 chars (16 left, <75%): hidden even while focused.
  fireEvent(input, 'focus');
  fireEvent.changeText(input, 'a'.repeat(44));
  expect(screen.queryByText(/left/)).toBeNull();
  expect(input).toHaveProp('aria-invalid', false);
  expect(flatStyle(input.props.style).borderColor).toBe(palettes.dark.primary);
  expect(button('Save')).toBeEnabled();

  // 45 chars (15 left, 75%): visible muted while focused, hidden when blurred.
  fireEvent.changeText(input, 'a'.repeat(45));
  const mutedCounter = screen.getByText('15 left');
  expect(flatStyle(mutedCounter.props.style).color).toBe(palettes.dark.onSurfaceVariant);
  expect(flatStyle(mutedCounter.props.style).fontVariant).toEqual(['tabular-nums']);
  expect(mutedCounter).toHaveProp('accessibilityLabel', '15 characters remaining');
  expect(mutedCounter.props.accessibilityLiveRegion).toBeUndefined();
  expect(mutedCounter.props['aria-live']).toBeUndefined();
  expect(button('Save')).toBeEnabled();

  fireEvent(input, 'blur');
  expect(screen.queryByText('15 left')).toBeNull();

  // 53 chars (7 left): still muted when focused.
  fireEvent(input, 'focus');
  fireEvent.changeText(input, 'a'.repeat(53));
  expect(flatStyle(screen.getByText('7 left').props.style).color).toBe(palettes.dark.onSurfaceVariant);

  // 54 chars (6 left, last 10%): contrast-safe amber warning, normal focused border, valid.
  fireEvent.changeText(input, 'a'.repeat(54));
  const warnCounter = screen.getByText('6 left');
  expect(flatStyle(warnCounter.props.style).color).toBe(INPUT_WARNING_COLORS.dark);
  expect(flatStyle(input.props.style).borderColor).toBe(palettes.dark.primary);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Save')).toBeEnabled();

  // 60 chars (0 left): still warning amber and VALID (no red border, no error text, Save enabled).
  fireEvent.changeText(input, 'a'.repeat(60));
  const zeroCounter = screen.getByText('0 left');
  expect(flatStyle(zeroCounter.props.style).color).toBe(INPUT_WARNING_COLORS.dark);
  expect(zeroCounter).toHaveProp('accessibilityLabel', '0 characters remaining');
  expect(input).toHaveProp('aria-invalid', false);
  expect(flatStyle(input.props.style).borderColor).toBe(palettes.dark.primary);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Save')).toBeEnabled();

  // Blurring at 0 left hides the counter because it is valid.
  fireEvent(input, 'blur');
  expect(screen.queryByText('0 left')).toBeNull();

  // 63 chars (-3, over limit): error red counter + red border + leading error text + Save disabled,
  // even when unfocused, and pasted text is never truncated.
  const overText = 'a'.repeat(63);
  fireEvent.changeText(input, overText);
  expect(input).toHaveProp('value', overText);
  expect(input).toHaveProp('aria-invalid', true);
  expect(input).toHaveProp('accessibilityHint', `Maximum ${PROFILE_LIMITS.displayName} characters`);
  const errorCounter = screen.getByText('-3');
  expect(flatStyle(errorCounter.props.style).color).toBe(palettes.dark.errorText);
  expect(errorCounter).toHaveProp('accessibilityLabel', '3 characters over the 60-character limit');
  expect(errorCounter.props.accessibilityLiveRegion).toBeUndefined();
  expect(flatStyle(input.props.style).borderColor).toBe(palettes.dark.errorText);
  expect(screen.getByRole('alert')).toHaveTextContent('Display name must be 60 characters or less.');
  expect(button('Save')).toBeDisabled();
  fireEvent.press(button('Save'));
  expect(props.onSave).not.toHaveBeenCalled();

  // Trimming back to 60 chars clears error state and re-enables Save.
  fireEvent(input, 'focus');
  fireEvent.changeText(input, 'a'.repeat(60));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('0 left')).toBeOnTheScreen();
  expect(flatStyle(input.props.style).borderColor).toBe(palettes.dark.primary);
  expect(button('Save')).toBeEnabled();
});

test('Status follows progressive disclosure (80% / <=28 left) and 4-state ladder (hidden -> muted -> amber <=14 -> red <0)', () => {
  render(<ProfileView {...props} profile={{ displayName: '', status: '' }} />);
  fireEvent.press(button('Edit profile'));
  const displayName = screen.getByLabelText('Display name');
  const status = screen.getByLabelText('Status');

  // Focus transition: blurring Display name after Status receives focus must not clobber Status focus.
  fireEvent(displayName, 'focus');
  fireEvent(status, 'focus');
  fireEvent(displayName, 'blur');

  // 111 chars (29 left, <80%): hidden while focused.
  fireEvent.changeText(status, 'b'.repeat(111));
  expect(screen.queryByText(/left/)).toBeNull();

  // 112 chars (28 left, 80%): visible muted while focused, hidden when blurred.
  fireEvent.changeText(status, 'b'.repeat(112));
  expect(flatStyle(screen.getByText('28 left').props.style).color).toBe(palettes.dark.onSurfaceVariant);
  fireEvent(status, 'blur');
  expect(screen.queryByText('28 left')).toBeNull();

  // 125 chars (15 left): still muted.
  fireEvent(status, 'focus');
  fireEvent.changeText(status, 'b'.repeat(125));
  expect(flatStyle(screen.getByText('15 left').props.style).color).toBe(palettes.dark.onSurfaceVariant);

  // 126 chars (14 left, last 10%): warning amber, valid.
  fireEvent.changeText(status, 'b'.repeat(126));
  expect(flatStyle(screen.getByText('14 left').props.style).color).toBe(INPUT_WARNING_COLORS.dark);
  expect(flatStyle(status.props.style).borderColor).toBe(palettes.dark.primary);
  expect(button('Save')).toBeEnabled();

  // 140 chars (0 left): warning amber, valid, Save enabled.
  fireEvent.changeText(status, 'b'.repeat(140));
  expect(flatStyle(screen.getByText('0 left').props.style).color).toBe(INPUT_WARNING_COLORS.dark);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Save')).toBeEnabled();

  // 143 chars (-3): over limit, stays visible when blurred, disables Save.
  fireEvent.changeText(status, 'b'.repeat(143));
  fireEvent(status, 'blur');
  expect(flatStyle(screen.getByText('-3').props.style).color).toBe(palettes.dark.errorText);
  expect(flatStyle(status.props.style).borderColor).toBe(palettes.dark.errorText);
  expect(screen.getByRole('alert')).toHaveTextContent('Status must be 140 characters or less.');
  expect(button('Save')).toBeDisabled();

  // When both fields are over limit, fixing only Display name keeps Save disabled until Status is valid too.
  fireEvent.changeText(displayName, 'a'.repeat(62));
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  expect(screen.getByText('-2')).toBeOnTheScreen();
  fireEvent.changeText(displayName, 'a'.repeat(60));
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(button('Save')).toBeDisabled();
  fireEvent.changeText(status, 'b'.repeat(140));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(button('Save')).toBeEnabled();
});

test('counts grapheme clusters via Intl.Segmenter, trims whitespace like Messenger.ts, and falls back safely to [...str].length', () => {
  render(<ProfileView {...props} profile={{ displayName: '', status: '' }} />);
  fireEvent.press(button('Edit profile'));
  const displayName = screen.getByLabelText('Display name');
  fireEvent(displayName, 'focus');

  // Surrogate-pair emoji (UTF-16 length 120) and ZWJ family emoji (UTF-16 length 660) each count as 1 grapheme.
  fireEvent.changeText(displayName, '🚆'.repeat(60));
  expect(screen.getByText('0 left')).toBeOnTheScreen();
  expect(button('Save')).toBeEnabled();

  fireEvent.changeText(displayName, '🚆'.repeat(61));
  expect(screen.getByText('-1')).toBeOnTheScreen();
  expect(button('Save')).toBeDisabled();

  fireEvent.changeText(displayName, '👨‍👩‍👧‍👦'.repeat(60));
  expect(screen.getByText('0 left')).toBeOnTheScreen();
  expect(button('Save')).toBeEnabled();

  fireEvent.changeText(displayName, '👨‍👩‍👧‍👦'.repeat(61));
  expect(screen.getByText('-1')).toBeOnTheScreen();
  expect(button('Save')).toBeDisabled();

  // Leading/trailing whitespace is trimmed before counting, matching Messenger.updateProfile.
  fireEvent.changeText(displayName, `   ${'a'.repeat(60)}   `);
  expect(screen.getByText('0 left')).toBeOnTheScreen();
  expect(button('Save')).toBeEnabled();

  fireEvent.changeText(displayName, `   ${'a'.repeat(44)}   `);
  expect(screen.queryByText(/left/)).toBeNull();
  expect(button('Save')).toBeEnabled();

  // Regional flags and combining diacritics count as single grapheme clusters.
  expect(countGraphemes('🇩🇪')).toBe(1);
  expect(countGraphemes('e\u0301')).toBe(1);
  expect(countGraphemes('')).toBe(0);

  // Fallback when Intl.Segmenter is absent or throws.
  const originalDescriptor = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');
  try {
    Object.defineProperty(Intl, 'Segmenter', { value: undefined, configurable: true, writable: true });
    expect(countGraphemes('🚆'.repeat(60))).toBe(60);

    Object.defineProperty(Intl, 'Segmenter', {
      value: function BrokenSegmenter() { throw new RangeError('unsupported'); },
      configurable: true,
      writable: true,
    });
    expect(countGraphemes('🚆'.repeat(12))).toBe(12);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(Intl, 'Segmenter', originalDescriptor);
    }
  }
});

test.each(['dark', 'light'] as ThemeMode[])('counter muted, warning amber, error text, and error border pass WCAG contrast in %s mode', (mode) => {
  const colors = palettes[mode];
  render(
    <ThemeContext.Provider value={mode}>
      <ProfileView {...props} profile={{ displayName: '', status: '' }} />
    </ThemeContext.Provider>,
  );
  fireEvent.press(button('Edit profile'));
  const displayName = screen.getByLabelText('Display name');
  fireEvent(displayName, 'focus');

  fireEvent.changeText(displayName, 'a'.repeat(45));
  const mutedColor = flatStyle(screen.getByText('15 left').props.style).color;
  expect(contrastRatio(mutedColor, colors.surfaceContainerLow)).toBeGreaterThanOrEqual(4.5);

  fireEvent.changeText(displayName, 'a'.repeat(54));
  const warningColor = flatStyle(screen.getByText('6 left').props.style).color;
  expect(warningColor).toBe(INPUT_WARNING_COLORS[mode]);
  expect(contrastRatio(warningColor, colors.surfaceContainerLow)).toBeGreaterThanOrEqual(4.5);

  fireEvent.changeText(displayName, 'a'.repeat(62));
  const errorColor = flatStyle(screen.getByText('-2').props.style).color;
  const borderColor = flatStyle(displayName.props.style).borderColor;
  expect(contrastRatio(errorColor, colors.surfaceContainerLow)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(borderColor, colors.surface)).toBeGreaterThanOrEqual(3);
  expect(contrastRatio(borderColor, colors.surfaceContainerLow)).toBeGreaterThanOrEqual(3);
});

test.each([
  { mode: 'light', width: 320, fontScale: 2, inset: 8, tileSize: 216 },
  { mode: 'dark', width: 768, fontScale: 1, inset: 0, tileSize: 216 },
] as const)('keeps local details and safety numbers out of the profile and contact discovery QR ($mode)', ({ mode, width, fontScale, inset, tileSize }) => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue({ width, height: 640, fontScale, scale: 2 });
  const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: inset, right: inset });
  render(
    <ThemeContext.Provider value={mode}>
      <ProfileView {...props} />
    </ThemeContext.Provider>,
  );
  const frame = screen.getByRole('image', { name: 'Contact QR code for @fixture' });
  const { padding, borderRadius, alignSelf } = Object.assign({}, ...frame.props.style);
  const qr = screen.UNSAFE_getByType(QRCode).props;
  expect(qr.value).toBe(encodeContactQr(account.username));
  expect(qr.value).not.toContain('fp=');
  expect(padding - borderRadius * (1 - Math.SQRT1_2)).toBeGreaterThanOrEqual(4 * qr.size / 21);
  expect(alignSelf).toBe('center');
  expect(qr.size + 2 * padding).toBe(tileSize);
  expect(screen.queryByText(/friends can scan/i)).toBeNull();
  expect(qr.backgroundColor).toBe(palettes[mode].qrBackground);
  expect(qr.color).toBe(palettes[mode].qrForeground);
  expect(screen.queryByText(/your safety number/i)).toBeNull();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  fireEvent.press(button('Move to a new phone'));
  expect(props.onMoveToNewPhone).toHaveBeenCalledTimes(1);
});

test('keeps long profile text and both editing actions available on a narrow large-text screen', () => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, fontScale: 2, scale: 2 });
  const username = 'maximilianalexanderschmidt2024';
  const longProfile = {
    displayName: 'Maximilian-Alexander Schmidt de la Cruz 和美 Ǫstergaard-Wong'.slice(0, PROFILE_LIMITS.displayName),
    status: 'Unterwegs zwischen Zürich und Hamburg 🚆\n'.concat(
      'https://example.org/travel/mitteleuropa/wanderwege-und-sehenswuerdigkeiten-in-der-region',
    ).slice(0, PROFILE_LIMITS.status),
  };
  render(<ProfileView {...props} account={{ ...account, username }} profile={longProfile} />);
  for (const text of [longProfile.displayName, longProfile.status]) {
    const node = screen.getByText(text);
    expect(node.props.numberOfLines).toBeUndefined();
  }
  expect(screen.getAllByText(`@${username}`)).toHaveLength(1);
  expect(screen.getAllByRole('button', { name: /edit/i })).toHaveLength(1);
  fireEvent.press(button('Edit profile'));
  const displayNameInput = screen.getByLabelText('Display name');
  const statusInput = screen.getByLabelText('Status');
  expect(displayNameInput).toHaveProp('value', longProfile.displayName);
  // Valid long profile hides counters until focused and never shows "used / max".
  expect(screen.queryByText(`${longProfile.status.length} / ${PROFILE_LIMITS.status}`)).toBeNull();
  expect(screen.queryByText(/left/)).toBeNull();
  fireEvent(statusInput, 'focus');
  const expectedStatusLeft = PROFILE_LIMITS.status - countGraphemes(longProfile.status.trim());
  expect(screen.getByText(`${expectedStatusLeft} left`)).toBeOnTheScreen();
  expect(button('Save')).toBeEnabled();
  expect(button('Cancel')).toBeEnabled();
});

test('keeps manual sharing instructions when a contact QR cannot be generated', () => {
  render(<ProfileView {...props} account={{ ...account, username: 'legacy_user' }} />);
  expect(screen.queryByRole('image', { name: /contact qr code/i })).toBeNull();
  expect(screen.getByText('@legacy_user')).toHaveProp('selectable', true);
  expect(screen.getByText(/enter your username in New Chat/i)).toBeOnTheScreen();
});

test('does not render any standalone safety number card or personal key fingerprint on My Profile', () => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  const metrics = { width: 320, height: 568, fontScale: 2, scale: 2 };
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue(metrics);
  jest.spyOn(RN, 'useWindowDimensions').mockReturnValue(metrics);
  const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });

  render(<ProfileView {...props} />);

  expect(screen.queryByText(/safety number/i)).toBeNull();
  expect(screen.queryByTestId('safety-number-card')).toBeNull();
  expect(screen.queryByTestId('safety-number-grid')).toBeNull();
  expect(screen.getByRole('header', { name: 'Share your account' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Device' })).toBeTruthy();
});

test('copies the username without @, shows temporary Copied feedback, and uses uppercase Settings-style section headings', async () => {
  jest.useFakeTimers();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValue(true);
  const clearSpy = jest.spyOn(globalThis, 'clearTimeout');
  try {
    const { unmountAsync } = render(<ProfileView {...props} />);

    for (const heading of ['Profile', 'Share your account', 'Device']) {
      const style = flatStyle(screen.getByRole('header', { name: heading }).props.style);
      expect(style.textTransform).toBe('uppercase');
      expect(style.fontSize).toBe(12);
    }

    const copyBtn = button('Copy username fixture');
    const copyStyle = typeof copyBtn.props.style === 'function'
      ? flatStyle(copyBtn.props.style({ pressed: false }))
      : flatStyle(copyBtn.props.style);
    expect(copyStyle.width).toBeGreaterThanOrEqual(48);
    expect(copyStyle.height).toBeGreaterThanOrEqual(48);

    await act(async () => {
      fireEvent.press(copyBtn);
    });
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('fixture');
    expect(button('Username copied')).toBeOnTheScreen();

    act(() => {
      jest.advanceTimersByTime(2000);
    });
    expect(button('Copy username fixture')).toBeOnTheScreen();

    await act(async () => {
      fireEvent.press(button('Copy username fixture'));
    });
    expect(button('Username copied')).toBeOnTheScreen();
    clearSpy.mockClear();
    await unmountAsync();
    expect(clearSpy).toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(2000);
    });
  } finally {
    jest.useRealTimers();
  }
});
