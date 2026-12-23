import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as RN from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { encodeContactQr } from '../src/service/contactQr';
import { PROFILE_LIMITS } from '../src/service/Messenger';
import { palettes } from '../src/theme/lucidColors';
import { ThemeContext } from '../src/theme/useTheme';

jest.mock('react-native-qrcode-svg', () => 'QRCode');
jest.mock('../src/service/Messenger', () => ({ PROFILE_LIMITS: { displayName: 60, status: 140 } }));
const { default: ProfileView } = jest.requireActual<typeof import('../src/views/ProfileView')>('../src/views/ProfileView');

const account = { userId: 'fixture', username: 'fixture' };
const profile = { displayName: 'Test display name', status: 'Reading\non the train' };
const props = {
  account, profile, avatar: 1, onBack: jest.fn(), onMoveToNewPhone: jest.fn(), onSave: jest.fn(),
};
const button = (name: string) => screen.getByRole('button', { name });

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

test('Edit profile is the only editing action, and cancel discards both fields', () => {
  render(<ProfileView {...props} profile={{ displayName: '', status: '' }} />);
  expect(screen.getByLabelText('Username @fixture')).toHaveProp('selectable', true);
  expect(screen.queryByText(/username is permanent/i)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add a status' })).toBeNull();
  fireEvent.press(button('Edit profile'));
  const status = screen.getByLabelText('Status');
  expect(status).toHaveProp('multiline', true);
  expect(status).toHaveProp('maxLength', PROFILE_LIMITS.status);
  expect(screen.getByLabelText('Display name')).toHaveProp('maxLength', PROFILE_LIMITS.displayName);
  expect(screen.getByText(/display name and status stay on this device/i)).toBeTruthy();
  fireEvent.changeText(status, 'Draft');
  expect(screen.getByText(`5 / ${PROFILE_LIMITS.status}`)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Display name'), 'Discard this');
  fireEvent.press(button('Cancel'));
  expect(props.onSave).not.toHaveBeenCalled();
  fireEvent.press(button('Edit profile'));
  expect(screen.getByLabelText('Display name')).toHaveProp('autoFocus', true);
  expect(screen.getAllByDisplayValue('')).toHaveLength(2);
});

test('a failed save keeps the draft for retry and never submits a username', async () => {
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
  fireEvent.press(button('Save'));
  expect(screen.getByRole('button', { name: 'Save', busy: true })).toBeDisabled();
  expect(button('Cancel')).toBeDisabled();
  expect(screen.getByLabelText('Status')).toHaveProp('editable', false);
  expect(props.onSave).toHaveBeenLastCalledWith({ displayName: profile.displayName, status: '' });
  await act(async () => { finish(); });
  expect(button('Edit profile')).toBeEnabled();
});

test.each([
  { mode: 'light', width: 320, fontScale: 2, inset: 8, tileSize: 240 },
  { mode: 'dark', width: 768, fontScale: 1, inset: 0, tileSize: 320 },
] as const)('keeps local details out of the contact QR and exposes transfer and safety information ($mode)', ({ mode, width, fontScale, inset, tileSize }) => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue({ width, height: 640, fontScale, scale: 2 });
  const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: inset, right: inset });
  const safetyNumber = 'abcde '.repeat(12).trim();
  render(
    <ThemeContext.Provider value={mode}>
      <ProfileView {...props} safetyNumber={safetyNumber} />
    </ThemeContext.Provider>,
  );
  const frame = screen.getByRole('image', { name: 'Contact QR code for @fixture' });
  const { padding, borderRadius, alignSelf } = Object.assign({}, ...frame.props.style);
  const qr = screen.UNSAFE_getByType(QRCode).props;
  expect(qr.value).toBe(encodeContactQr(account.username, safetyNumber));
  expect(padding - borderRadius * (1 - Math.SQRT1_2)).toBeGreaterThanOrEqual(4 * qr.size / 21);
  expect(alignSelf).toBe('center');
  expect(qr.size + 2 * padding).toBe(tileSize);
  expect(screen.queryByText(/friends can scan/i)).toBeNull();
  expect(qr.backgroundColor).toBe(palettes[mode].qrBackground);
  expect(qr.color).toBe(palettes[mode].qrForeground);
  expect(screen.getByLabelText(`Safety number ${safetyNumber.split(' ').join(', ')}`)).toBeTruthy();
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
  expect(screen.getByLabelText('Display name')).toHaveProp('value', longProfile.displayName);
  expect(screen.getByText(`${longProfile.status.length} / ${PROFILE_LIMITS.status}`)).toBeTruthy();
  expect(button('Save')).toBeEnabled();
  expect(button('Cancel')).toBeEnabled();
});

test('keeps manual sharing instructions when a contact QR cannot be generated', () => {
  render(<ProfileView {...props} account={{ ...account, username: 'legacy_user' }} />);
  expect(screen.queryByRole('image', { name: /contact qr code/i })).toBeNull();
  expect(screen.getByText('@legacy_user')).toHaveProp('selectable', true);
  expect(screen.getByText(/enter your username in New Chat/i)).toBeOnTheScreen();
});

test('renders responsive SafetyNumber directly inside the card at 320x568 @ 2x without horizontal ScrollView or oversized minWidth', () => {
  const host = jest.requireMock<typeof import('react-native')>('react-native');
  const metrics = { width: 320, height: 568, fontScale: 2, scale: 2 };
  jest.spyOn(host, 'useWindowDimensions').mockReturnValue(metrics);
  jest.spyOn(RN, 'useWindowDimensions').mockReturnValue(metrics);
  const safeArea = jest.requireMock<typeof import('react-native-safe-area-context')>('react-native-safe-area-context');
  jest.spyOn(safeArea, 'useSafeAreaInsets').mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
  const safetyNumber = '1a2b3 4c5d6 7e8f9 0a1b2 3c4d5 6e7f8 9a0b1 2c3d4 5e6f7 8a9b0 c1d2e f3a4b';

  render(<ProfileView {...props} safetyNumber={safetyNumber} />);

  const safetyCard = screen.getByLabelText(`Safety number ${safetyNumber.split(' ').join(', ')}`);
  let ancestor = safetyCard.parent;
  while (ancestor) {
    expect(ancestor.props.horizontal).not.toBe(true);
    const mergedStyle = Object.assign({}, ...[ancestor.props.style].flat(Infinity).filter(Boolean));
    expect(mergedStyle.minWidth).toBeUndefined();
    ancestor = ancestor.parent;
  }

  const firstGroup = screen.getByText('1a2b3');
  expect(firstGroup.parent?.props.children).toHaveLength(2);
  const rowStyle = Object.assign({}, ...[firstGroup.parent?.props.style].flat(Infinity).filter(Boolean));
  expect(rowStyle.flexWrap).toBe('wrap');
});
