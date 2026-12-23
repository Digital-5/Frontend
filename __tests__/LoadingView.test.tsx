import '../test/chatHost';
import { act, render, screen } from '@testing-library/react-native';
import LoadingView from '../src/components/LoadingView';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('does not show activity for a screen that resolves quickly', () => {
  const { unmount } = render(<LoadingView />);
  act(() => jest.advanceTimersByTime(100));
  expect(screen.queryByRole('progressbar')).toBeNull();
  unmount();
  expect(jest.getTimerCount()).toBe(0);
});

it('shows a loading indicator when the wait persists', () => {
  render(<LoadingView />);
  act(() => jest.advanceTimersByTime(250));
  expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
});
