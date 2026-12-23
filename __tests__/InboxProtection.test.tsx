import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ActivityIndicator } from 'react-native';
import InboxProtection from '../src/components/InboxProtection';

jest.mock('../src/service/config', () => ({ getApiUrl: () => 'https://example.test' }));

const request = { senderId: 's1', username: 'reader', requestId: 'request-1' };

function deferred<T>() {
  let resolve!: (_value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test.each([
  ['Refresh requests', 'Refresh requests'],
  ['Enable inbox protection', 'Enable inbox protection'],
  ['Accept request from reader', 'Accept'],
])('keeps the screen steady during a quick %s action', async (name, label) => {
  const refresh = deferred<typeof request[]>();
  const decision = deferred<void>();
  const onReadRequests = jest.fn(async () => [request]);
  if (label === 'Refresh requests') onReadRequests.mockResolvedValueOnce([request]).mockImplementationOnce(() => refresh.promise);
  const actions = {
    onReadProtection: jest.fn(async () => false),
    onReadRequests,
    onEnableProtection: jest.fn(() => decision.promise),
    onAccept: jest.fn(() => decision.promise),
    onDecline: jest.fn(),
    onBlock: jest.fn(),
  };
  render(<InboxProtection actions={actions} />);
  const heading = await screen.findByText('Inbox protection is off');
  const button = () => screen.getByLabelText(name);
  const labelStyle = screen.getByText(label).props.style;
  const invoke = label === 'Refresh requests' ? onReadRequests : label === 'Accept' ? actions.onAccept : actions.onEnableProtection;
  const callsBefore = invoke.mock.calls.length;
  act(() => {
    fireEvent.press(button());
    fireEvent.press(button());
  });

  expect(invoke).toHaveBeenCalledTimes(callsBefore + 1);
  expect(button()).toBeBusy();
  expect(button()).toBeDisabled();
  const other = label === 'Refresh requests' ? 'Accept request from reader' : 'Refresh requests';
  const otherButton = screen.getByLabelText(other);
  expect(otherButton).not.toBeBusy();
  expect(otherButton).toBeDisabled();
  expect(screen.getByText('Inbox protection is off')).toBe(heading);
  expect(screen.queryByText('Enabling inbox protection…')).toBeNull();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  expect(screen.getByText(label).props.style).toEqual(labelStyle);

  await act(async () => {
    if (label === 'Refresh requests') refresh.resolve([]);
    else decision.resolve(undefined);
  });
  const refreshed = screen.getByLabelText('Refresh requests');
  expect(refreshed).not.toBeBusy();
  expect(refreshed).toBeEnabled();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();
  if (label === 'Enable inbox protection') {
    expect(screen.getByText('Inbox protection is on')).toBeTruthy();
    expect(onReadRequests).toHaveBeenCalledTimes(1);
    expect(actions.onReadProtection).toHaveBeenCalledTimes(1);
  }
});
