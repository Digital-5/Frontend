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

it('shares the full details when the error is tapped', () => {
  render(<ErrorDetails details={details} />);
  fireEvent.press(screen.getByHintText('Opens the share sheet with the full error'));
  expect(Share.share).toHaveBeenCalledWith({ message: details });
});
