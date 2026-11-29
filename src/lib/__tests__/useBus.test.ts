import { act, renderHook } from '@testing-library/react-native';
import { flush, freshModule, mockFetch } from '../../../tests/helpers';

jest.mock('../bus', () => ({ loadTimetable: jest.fn() }));
jest.mock('../gtfsRt', () => ({ fetchRealtime: jest.fn() }));

function load() {
  return freshModule(() => ({
    ...(require('../useBus') as typeof import('../useBus')),
    ...(require('../refresh') as typeof import('../refresh')),
    bus: require('../bus') as { loadTimetable: jest.Mock },
    rt: require('../gtfsRt') as { fetchRealtime: jest.Mock },
  }));
}
const settle = () => act(() => flush(10));

beforeEach(() => mockFetch(() => new Response('')));

test('useTimetable loads when active; pull to refresh retries only after a failure', async () => {
  const m = load();
  m.bus.loadTimetable.mockRejectedValueOnce(new Error('HTTP 502')).mockResolvedValue({ trips: [] });
  const { result } = await renderHook(() => m.useTimetable(true));
  await settle();
  expect(result.current).toEqual({ timetable: null, error: 'HTTP 502' });
  await act(() => m.refreshAll());
  expect(result.current).toEqual({ timetable: { trips: [] }, error: null });
  await act(() => m.refreshAll());
  expect(m.bus.loadTimetable).toHaveBeenCalledTimes(2);
});

test('useTimetable does nothing while inactive', async () => {
  const m = load();
  await renderHook(() => m.useTimetable(false));
  await settle();
  expect(m.bus.loadTimetable).not.toHaveBeenCalled();
});

test('useRealtime polls every 30 s and falls back to the timetable (null) on failure', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const m = load();
  const feed = { timestamp: 1, trips: new Map() };
  m.rt.fetchRealtime.mockResolvedValueOnce(feed).mockRejectedValueOnce(new Error('down')).mockResolvedValue(feed);
  const { result } = await renderHook(() => m.useRealtime(true));
  await settle();
  expect(result.current).toBe(feed);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
    await flush(10);
  });
  expect(result.current).toBeNull();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(30_000);
    await flush(10);
  });
  expect(result.current).toBe(feed);
});
