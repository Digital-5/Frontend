import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import ErrorDetails, { errorSummary } from '../src/components/ErrorDetails';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', TouchableOpacity: 'TouchableOpacity',
  StyleSheet: {
    create: (s: unknown) => s,
    flatten: (s: unknown) => Array.isArray(s) ? Object.assign({}, ...s.flat(Infinity).filter(Boolean)) : s,
  },
  Share: { share: jest.fn(async () => ({ action: 'sharedAction' })) },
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
  expect(screen.getByText(retry)).toBeTruthy();
  fireEvent.press(screen.getByHintText('Shares only the error category and count'));
  expect(Share.share).toHaveBeenLastCalledWith({ message: 'App error: 1' });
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
  expect(expanded.props.selectable).toBe(false);

  fireEvent.press(screen.getByHintText('Shares only the error category and count'));
  expect(Share.share).toHaveBeenLastCalledWith({ message: 'App error: 1' });
});

it('renders expanded details as a sibling outside the share TouchableOpacity so screen readers can read it', () => {
  jest.mocked(Share.share).mockClear();
  render(<ErrorDetails details={details} label="app error" />);
  fireEvent.press(screen.getByRole('button', { name: 'Expand app error' }));

  const shareButton = screen.getByHintText('Shares only the error category and count');
  const expanded = screen.getByText(details);
  let ancestor = expanded.parent;
  let insideShareButton = false;
  while (ancestor) {
    if (ancestor === shareButton) {
      insideShareButton = true;
      break;
    }
    ancestor = ancestor.parent;
  }
  expect(insideShareButton).toBe(false);
  expect(expanded.props.selectable).toBe(false);
  // Tapping expanded text does not trigger share; only the share trigger does.
  fireEvent.press(expanded);
  expect(Share.share).not.toHaveBeenCalled();
});

it('gives share trigger and Expand/Collapse toggle at least 44px touch targets with centered layout', () => {
  render(<ErrorDetails details={details} label="app error" />);
  const shareStyle = StyleSheet.flatten(screen.getByHintText('Shares only the error category and count').props.style);
  const toggleStyle = StyleSheet.flatten(screen.getByRole('button', { name: 'Expand app error' }).props.style);
  expect(shareStyle.minHeight).toBeGreaterThanOrEqual(44);
  expect(shareStyle.paddingVertical).toBe(10);
  expect(shareStyle.justifyContent).toBe('center');
  expect(toggleStyle.minHeight).toBeGreaterThanOrEqual(44);
  expect(toggleStyle.justifyContent).toBe('center');
});

it('resets expanded state to false whenever details prop changes', () => {
  const nextDetails = 'Error: Timeout\n    at send (api.ts:9:9)';
  const { rerender } = render(<ErrorDetails details={details} label="app error" />);
  fireEvent.press(screen.getByRole('button', { name: 'Expand app error' }));
  expect(screen.getByText(details)).toBeTruthy();

  rerender(<ErrorDetails details={nextDetails} label="app error" />);
  expect(screen.queryByText(nextDetails)).toBeNull();
  expect(screen.getByText('Error: Timeout')).toBeTruthy();
  const toggle = screen.getByRole('button', { name: 'Expand app error' });
  expect(toggle.props.accessibilityState).toEqual({ expanded: false });
  expect(toggle.props['aria-expanded']).toBe(false);
});

it('hides Expand/Collapse button for single-line errors and shows it for multi-line errors', () => {
  const { rerender } = render(<ErrorDetails source="crash" details="Fatal uncaught error: 1" />);
  expect(screen.getByText('Fatal uncaught error: 1')).toBeTruthy();
  expect(screen.queryByText('Expand')).toBeNull();
  expect(screen.queryByRole('button', { name: /Expand/ })).toBeNull();

  rerender(<ErrorDetails source="crash" details={'  Fatal uncaught error: 1  \n'} />);
  expect(screen.queryByText('Expand')).toBeNull();

  rerender(<ErrorDetails source="crash" details={'Fatal uncaught error: 1\n    at run (app.ts:1:1)'} />);
  expect(screen.getByRole('button', { name: 'Expand crash report' })).toBeTruthy();
});

it('sets aria-expanded on the toggle and hides decorative icons from accessibility', () => {
  render(<ErrorDetails details={details} label="app error" />);
  const toggle = screen.getByRole('button', { name: 'Expand app error' });
  expect(toggle.props['aria-expanded']).toBe(false);

  const icons = screen.UNSAFE_getAllByType(Ionicons);
  expect(icons.length).toBeGreaterThanOrEqual(2);
  for (const icon of icons) {
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.accessibilityElementsHidden).toBe(true);
    expect(icon.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(icon.props['aria-hidden']).toBe(true);
  }

  fireEvent.press(toggle);
  expect(screen.getByRole('button', { name: 'Collapse app error' }).props['aria-expanded']).toBe(true);
});
