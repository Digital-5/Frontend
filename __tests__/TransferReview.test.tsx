import '../test/chatHost';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import TransferSendView from '../src/views/TransferSendView';
import * as Messenger from '../src/service/Messenger';

jest.mock('../src/service/Messenger', () => ({
  parseTransferQr: () => 'key', describeTransferKey: async () => ({ safetyCode: '12345' }), approveTransfer: jest.fn(),
  transferState: jest.fn(), forgetMovedAccount: jest.fn(),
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

beforeEach(async () => {
  jest.clearAllMocks();
  jest.mocked(Messenger.approveTransfer).mockReset().mockRejectedValue(new Messenger.UnreadableEnvelopes([7, 13]));
  render(<TransferSendView account={{ userId: 'fixture', username: 'fixture' }} onBack={jest.fn()} onMoved={onMoved} />);
  await tap('Scan code on new phone');
  await act(async () => { fireEvent(screen.UNSAFE_getByProps({ facing: 'back' }), 'barcodeScanned', { data: 'fixture' }); });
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
