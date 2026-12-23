import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import ErrorDetails, { errorSummary } from '../src/components/ErrorDetails';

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

it('exposes only the first non-empty line in errorSummary and collapsed view, never line 2', () => {
  const withHermesFrame = 'Save server URL\ntransport@http://localhost:8081/bundle.js:1:2\nsecret=fixture';
  const withSecretBody = '\n  Retry failed  \nBearer synthetic.payload.signature; key=fixture-key';
  expect(errorSummary(withHermesFrame)).toBe('Save server URL');
  expect(errorSummary(withSecretBody)).toBe('Retry failed');
  expect(errorSummary('Fatal uncaught error: 1')).toBe('Fatal uncaught error: 1');

  render(<ErrorDetails details={withSecretBody} label="app error" />);
  expect(screen.getByText('Retry failed')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Error: Retry failed' })).toBeTruthy();
  expect(screen.queryByText(/Bearer synthetic/)).toBeNull();
  expect(screen.queryByLabelText(/Bearer synthetic/)).toBeNull();
});

it('labels Expand and Collapse toggles distinctly using the card label and source defaults', () => {
  const { rerender } = render(<ErrorDetails details={details} label="Last app error" />);
  const toggle = screen.getByRole('button', { name: 'Expand Last app error' });
  expect(toggle.props.accessibilityState).toEqual({ expanded: false });

  fireEvent.press(toggle);
  const collapse = screen.getByRole('button', { name: 'Collapse Last app error' });
  expect(collapse.props.accessibilityState).toEqual({ expanded: true });

  rerender(<ErrorDetails source="server" details={details} />);
  expect(screen.getByRole('button', { name: 'Collapse server error' })).toBeTruthy();

  rerender(<ErrorDetails source="crash" details={details} />);
  expect(screen.getByRole('button', { name: 'Collapse crash report' })).toBeTruthy();
});

it('keeps expanded error details non-selectable while preserving category-only share', () => {
  render(<ErrorDetails details={details} label="app error" />);
  fireEvent.press(screen.getByRole('button', { name: 'Expand app error' }));
  const expanded = screen.getByText(details);
  expect(expanded.props.selectable).toBeFalsy();

  fireEvent.press(screen.getByHintText('Shares only the error category and count'));
  expect(Share.share).toHaveBeenLastCalledWith({ message: 'App error: 1' });
});
