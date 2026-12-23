import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { ThemeContext } from '../src/theme/useTheme';
import ActivationView from '../src/views/ActivationView';
import SignupView from '../src/views/SignupView';

const getStringAsync = jest.fn<Promise<string>, []>();
Object.assign(jest.requireMock('expo-clipboard'), { getStringAsync });

const inviteCode = 'Ab-_9'.repeat(8) + 'xY0';
const usernameNotice = 'You can’t change your username after signup.';
const platform = Platform.OS;
const control = (label: string) => screen.getByLabelText(label);
const tap = (label: string) => act(async () => { await fireEvent.press(control(label)); });

beforeEach(() => { jest.resetAllMocks(); });
afterEach(() => { jest.restoreAllMocks(); Platform.OS = platform; });

describe('Invite entry', () => {
  test('signup reads only on Paste and submits the exact trimmed code only on Create account', async () => {
    const onSubmit = jest.fn();
    const onMoveFromOldPhone = jest.fn();
    let finishPaste!: (text: string) => void;
    getStringAsync.mockReturnValue(new Promise((resolve) => { finishPaste = resolve; }));
    render(<SignupView onSubmit={onSubmit} onMoveFromOldPhone={onMoveFromOldPhone} />);
    fireEvent.changeText(control('Username'), 'user123');
    fireEvent(control('Invite code'), 'focus');
    expect(getStringAsync).not.toHaveBeenCalled();
    fireEvent.press(control('Paste'));
    fireEvent.press(control('Paste'));
    expect(getStringAsync).toHaveBeenCalledTimes(1);
    expect(control('Paste')).toBeDisabled();
    expect(control('Paste')).toHaveProp('aria-busy', true);
    expect(screen.getByText('Paste')).toBeVisible();
    expect(control('Create account')).toBeDisabled();
    expect(control('Move from my old phone')).toBeDisabled();
    fireEvent.press(control('Move from my old phone'));
    expect(onMoveFromOldPhone).not.toHaveBeenCalled();
    await act(async () => finishPaste(` \n${inviteCode}\t `));
    expect(control('Paste')).toBeEnabled();
    expect(control('Paste')).toHaveProp('aria-busy', false);
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    expect(screen.getByText('Code pasted.')).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(onSubmit).not.toHaveBeenCalled();
    await tap('Create account');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ username: 'user123', inviteCode });
  });

  test('activation keeps a labeled Paste action at large text sizes without submitting on paste', async () => {
    const native = jest.requireMock<typeof import('react-native')>('react-native');
    jest.spyOn(native, 'useWindowDimensions').mockReturnValue({ width: 320, height: 640, scale: 1, fontScale: 2 });
    const onSubmit = jest.fn();
    getStringAsync.mockResolvedValue(inviteCode);
    render(<ActivationView username="user123" onSubmit={onSubmit} onRefresh={jest.fn()} onOpenSettings={jest.fn()} />);
    const paste = screen.getByRole('button', { name: 'Paste' });
    expect(paste).toHaveProp('accessibilityHint', 'Paste the invite code from your clipboard');
    expect(screen.getByText('Invite code')).toBeVisible();
    expect(screen.getByText('Paste')).toBeVisible();
    fireEvent(paste, 'focus');
    expect(getStringAsync).not.toHaveBeenCalled();
    await tap('Paste');
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('checks the username and rejects malformed codes on explicit submit without silently repairing them', async () => {
    const onSubmit = jest.fn();
    render(<SignupView onSubmit={onSubmit} />);
    expect(screen.getByText(usernameNotice)).toBeVisible();
    expect(control('Username')).toHaveProp('accessibilityHint', expect.stringContaining(usernameNotice));
    fireEvent.changeText(control('Username'), 'Upper');
    fireEvent.changeText(control('Invite code'), inviteCode);
    await tap('Create account');
    expect(control('Username')).toHaveProp('aria-invalid', true);
    expect(screen.getByText(usernameNotice)).toBeVisible();
    expect(screen.getByText(/Invalid username\. Use 4-30 lowercase letters or numbers\./)).toBeVisible();
    fireEvent.changeText(control('Username'), 'user123');
    for (const code of [inviteCode.slice(1), inviteCode + 'x', inviteCode.replace('-', '- '), inviteCode.replace('_', '/')]) {
      fireEvent.changeText(control('Invite code'), code);
      expect(screen.queryByText(/invalid or expired/i)).toBeNull();
      await tap('Create account');
      expect(screen.getByText(/invalid or expired/i)).toHaveProp('accessibilityLiveRegion', 'polite');
      expect(control('Invite code')).toHaveDisplayValue(code);
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('failed and empty clipboard reads preserve manual entry without exposing native errors', async () => {
    getStringAsync.mockRejectedValueOnce(new Error('native detail')).mockResolvedValueOnce('   ');
    render(<SignupView onSubmit={jest.fn()} />);
    for (const draft of ['first', 'second']) {
      fireEvent.changeText(control('Invite code'), draft);
      await tap('Paste');
      expect(screen.getByText(/could not paste/i)).toBeTruthy();
      expect(screen.queryByText(/native detail/)).toBeNull();
      expect(control('Invite code')).toHaveDisplayValue(draft);
    }
  });

  test('transfer needs no invite, but an unfinished signup can only retry the saved account', async () => {
    const props = { onSubmit: jest.fn(), onMoveFromOldPhone: jest.fn(), onRetry: jest.fn() };
    const view = render(<SignupView {...props} />);
    const transfer = screen.getByRole('button', { name: 'Move from my old phone' });
    expect(transfer).toHaveProp('accessibilityHint', 'No invite needed.');
    fireEvent.press(screen.getByText('No invite needed.'));
    expect(props.onMoveFromOldPhone).toHaveBeenCalledTimes(1);
    fireEvent.changeText(control('Invite code'), inviteCode);
    view.rerender(<SignupView {...props} pendingUsername="saved123" error="Try again later." />);
    expect(screen.getByText('@saved123')).toBeTruthy();
    expect(screen.queryByText(usernameNotice)).toBeNull();
    expect(screen.getByText('Try again later.')).toBeTruthy();
    for (const label of ['Username', 'Invite code', 'Paste', 'Create account', 'Move from my old phone']) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(props.onRetry).not.toHaveBeenCalled();
    await tap('Retry signup');
    expect(props.onRetry).toHaveBeenCalledTimes(1);
    expect(props.onSubmit).not.toHaveBeenCalled();
    view.rerender(<SignupView {...props} />);
    expect(control('Invite code')).toHaveDisplayValue('');
  });

  test('the light web preview permits local entry and settings but no signup or transfer', async () => {
    Platform.OS = 'web';
    const props = { onSubmit: jest.fn(), onMoveFromOldPhone: jest.fn(), onOpenSettings: jest.fn() };
    getStringAsync.mockResolvedValue(inviteCode);
    render(<ThemeContext.Provider value="light"><SignupView {...props} /></ThemeContext.Provider>);
    expect(control('Username')).toBeDisabled();
    const notice = screen.getByText(usernameNotice);
    expect(control('Username').props['aria-describedby'].split(' ')).toContain(notice.props.nativeID);
    expect(screen.getByText(/use the mobile app/i)).toBeTruthy();
    expect(screen.queryByLabelText('Move from my old phone')).toBeNull();
    await tap('Paste');
    expect(control('Invite code')).toHaveDisplayValue(inviteCode);
    fireEvent.changeText(control('Invite code'), 'edited');
    expect(control('Invite code')).toHaveDisplayValue('edited');
    expect(screen.queryByText('Code pasted.')).toBeNull();
    expect(control('Create account')).toBeDisabled();
    await tap('Create account');
    expect(props.onSubmit).not.toHaveBeenCalled();
    await tap('Settings');
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  test('activation accepts native paste or typing, checks separately, and only offers Continue during grace', async () => {
    const props = { username: 'user123', onSubmit: jest.fn(), onRefresh: jest.fn(), onOpenSettings: jest.fn() };
    const view = render(<ActivationView {...props} />);
    expect(screen.getByText(/signed in as @user123/i)).toBeTruthy();
    expect(screen.queryByText(usernameNotice)).toBeNull();
    expect(screen.queryByLabelText('Continue')).toBeNull();
    expect(props.onRefresh).not.toHaveBeenCalled();
    await tap('Check again');
    expect(props.onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.changeText(control('Invite code'), ` \n${inviteCode}\t`);
    expect(getStringAsync).not.toHaveBeenCalled();
    expect(props.onSubmit).not.toHaveBeenCalled();
    await tap('Activate account');
    expect(props.onSubmit).toHaveBeenCalledWith(inviteCode);
    const onContinue = jest.fn();
    view.rerender(<ActivationView {...props} onContinue={onContinue} />);
    await tap('Continue');
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  test('an in-flight activation locks editing, submission, refresh and navigation until completion', async () => {
    let finish!: () => void;
    const onSubmit = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const onRefresh = jest.fn();
    const onContinue = jest.fn();
    render(<ActivationView username="user123" onSubmit={onSubmit} onRefresh={onRefresh}
      onOpenSettings={jest.fn()} onContinue={onContinue} />);
    fireEvent.changeText(control('Invite code'), inviteCode);
    fireEvent.press(control('Activate account'));
    for (const label of ['Invite code', 'Paste', 'Activate account', 'Check again', 'Continue', 'Settings']) {
      expect(control(label)).toBeDisabled();
    }
    fireEvent.press(control('Activate account'));
    fireEvent.press(control('Check again'));
    fireEvent.press(control('Continue'));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onRefresh).not.toHaveBeenCalled();
    expect(onContinue).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(control('Continue')).toBeEnabled();
  });
});
