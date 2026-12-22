import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import ErrorDetails from '../src/components/ErrorDetails';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
  StyleSheet: { create: (s: unknown) => s, flatten: (s: unknown) => s }, Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Icon' }));

Object.assign(globalThis, { IS_REACT_NATIVE_TEST_ENVIRONMENT: true });

const details = 'Error: Network request failed\n    at fetch (api.ts:1:1)\n    at checkServer (api.ts:2:2)';

it('shows only the summary until expanded', () => {
  render(<ErrorDetails details={details} />);
  expect(screen.getByText('Error: Network request failed')).toBeTruthy();
  expect(screen.queryByText(details)).toBeNull();

  fireEvent.press(screen.getByText('Expand'));
  expect(screen.getByText(details)).toBeTruthy();

  fireEvent.press(screen.getByText('Collapse'));
  expect(screen.queryByText(details)).toBeNull();
});

it.each([['server', 'Server check error: 1'], ['crash', 'Uncaught error: 1']] as const)(
  'shares the fixed %s count, not the displayed details', (source, message) => {
    render(<ErrorDetails source={source} details={details} />);
    fireEvent.press(screen.getByHintText('Shares only the error category and count'));
    expect(Share.share).toHaveBeenLastCalledWith({ message });
  },
);

it('shares only the category and count, even after expanding a retry error', () => {
  const retry = 'Retry failed for 00000000-0000-4000-8000-000000000017 at 2040-01-02T03:04:05Z'
    + '\nBearer synthetic.payload.signature; key=fixture-key; text=fixture-message';
  render(<ErrorDetails details={retry} />);
  fireEvent.press(screen.getByText('Expand'));
  fireEvent.press(screen.getByText(retry));
  expect(Share.share).toHaveBeenCalledWith({ message: 'App error: 1' });
});
