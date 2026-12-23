import '../test/chatHost';
import { act, render, screen } from '@testing-library/react-native';
import { ActivityIndicator, View } from 'react-native';
import LoadingView from '../src/components/LoadingView';

const rnMock = jest.requireMock<Record<string, unknown>>('react-native');
const isReduceMotionEnabled = jest.fn(async () => false);
const addEventListener = jest.fn((_event: string, _listener: (enabled: boolean) => void) => ({ remove: jest.fn() }));
let reduceMotionListener: ((enabled: boolean) => void) | null = null;

beforeEach(() => {
  jest.useFakeTimers();
  reduceMotionListener = null;
  isReduceMotionEnabled.mockReset().mockResolvedValue(false);
  addEventListener.mockReset().mockImplementation((_event: string, listener: (enabled: boolean) => void) => {
    reduceMotionListener = listener;
    return { remove: jest.fn() };
  });
  rnMock.AccessibilityInfo = {
    isReduceMotionEnabled,
    addEventListener,
  };
});

afterEach(() => {
  jest.useRealTimers();
});

it('does not show activity for a screen that resolves quickly', () => {
  const { unmount } = render(<LoadingView />);
  act(() => jest.advanceTimersByTime(100));
  expect(screen.queryByRole('progressbar')).toBeNull();
  unmount();
  expect(jest.getTimerCount()).toBe(0);
});

it('shows a centered loading indicator when the wait persists', async () => {
  render(<LoadingView />);
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  const progress = screen.getByRole('progressbar', { name: 'Loading' });
  expect(progress).toBeTruthy();
  expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
  const root = screen.UNSAFE_getAllByType(View)[0];
  const flatStyle = Object.assign({}, ...[root.props.style].flat(Infinity).filter(Boolean));
  expect(flatStyle).toMatchObject({
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  });
});

it('renders a static subtle progressbar without ActivityIndicator when reduced motion is enabled', async () => {
  isReduceMotionEnabled.mockResolvedValue(true);
  render(<LoadingView />);
  await act(async () => {
    jest.advanceTimersByTime(250);
  });
  const progress = screen.getByRole('progressbar', { name: 'Loading' });
  expect(progress).toBeTruthy();
  expect(screen.UNSAFE_queryByType(ActivityIndicator)).toBeNull();

  // Live toggle back to motion restores ActivityIndicator via useReducedMotion.
  await act(async () => {
    reduceMotionListener?.(false);
  });
  expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
});
