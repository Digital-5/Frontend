import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { IdentityReview } from '../src/components/IdentityReview';
import type { IdentityComparison } from '../src/service/Messenger';

const comparison: IdentityComparison = { peer: 'peer', fingerprint: 'peer-code', ownFingerprint: 'my-code', revision: 0, heldIds: ['id1'] };
const tap = (s: string) => act(async () => { fireEvent.press(screen.getByText(s)); });
const props = { isRequired: true, isVerified: false, hasHeld: true,
  onCancelHeld: jest.fn(), onCompare: jest.fn(), onMatch: jest.fn(), onMismatch: jest.fn() };
beforeEach(() => { jest.clearAllMocks(); props.onCompare.mockResolvedValue(comparison); });

test('shows both codes and only the explicit match releases the reviewed text', async () => {
  render(<IdentityReview {...props} />);
  expect(screen.getByText(/hasn’t been sent/i)).toBeTruthy();
  await tap('Compare security codes');
  expect(screen.getByLabelText('Safety number peer-code')).toBeTruthy();
  expect(screen.getByLabelText('Safety number my-code')).toBeTruthy();
  expect(props.onMatch).not.toHaveBeenCalled();
  await tap('Codes match — send 1 held message');
  expect(props.onMatch).toHaveBeenCalledWith(comparison);
});

test('mismatch cancels the reviewed sends without matching', async () => {
  render(<IdentityReview {...props} />); await tap('Compare security codes');
  await tap('Codes don’t match — cancel');
  expect(props.onMismatch).toHaveBeenCalledWith(comparison); expect(props.onMatch).not.toHaveBeenCalled();
});

test('first contact comparison is optional and closing it does not verify', async () => {
  props.onCompare.mockResolvedValue({ ...comparison, heldIds: [] });
  render(<IdentityReview {...props} isRequired={false} hasHeld={false} />);
  expect(screen.getByText(/unverified/i)).toBeTruthy();
  expect(props.onCompare).not.toHaveBeenCalled(); await tap('Compare security codes'); await tap('Not now');
  expect(props.onMismatch).not.toHaveBeenCalled(); expect(props.onMatch).not.toHaveBeenCalled();
});

test('a held send can be cancelled without fetching a replacement code', async () => {
  const onCancelHeld = jest.fn(); render(<IdentityReview {...props} onCancelHeld={onCancelHeld} />);
  await tap('Cancel held messages');
  expect(onCancelHeld).toHaveBeenCalledTimes(1); expect(props.onCompare).not.toHaveBeenCalled();
  expect(props.onMatch).not.toHaveBeenCalled();
});
