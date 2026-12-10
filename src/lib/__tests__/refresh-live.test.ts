import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { flush, json, mockFetch } from '../../../tests/helpers';
import { refreshAll, useOnRefresh } from '../refresh';
import { createStore } from '../store';
import { useAttendance, useNow } from '../useLive';

test('createStore: merges patches and notifies subscribers', async () => {
  const store = createStore({ a: 1, b: 'x' });
  const { result } = await renderHook(() => store.useValue());
  await act(async () => store.set({ a: 2 }));
  expect(result.current).toEqual({ a: 2, b: 'x' });
  expect(store.get()).toBe(result.current);
});

describe('pull to refresh', () => {
  it('runs every mounted handler (the latest version of each) and waits for them', async () => {
    const calls: string[] = [];
    let resolveSlow!: () => void;
    const a = await renderHook(({ n }: { n: number }) => useOnRefresh(() => calls.push(`a${n}`)), { initialProps: { n: 1 } });
    await renderHook(() => useOnRefresh(() => new Promise<void>((r) => (resolveSlow = () => (calls.push('slow'), r())))));
    await a.rerender({ n: 2 });
    let done = false;
    const all = refreshAll().then(() => (done = true));
    await flush();
    expect(calls).toEqual(['a2']);
    expect(done).toBe(false);
    resolveSlow();
    await all;
    expect(calls).toEqual(['a2', 'slow']);
  });

  it('never throws, and gives up on a hung handler after 15 s', async () => {
    jest.useFakeTimers();
    await renderHook(() => useOnRefresh(() => Promise.reject(new Error('x'))));
    await renderHook(() => useOnRefresh(() => new Promise(() => {})));
    const all = refreshAll();
    await jest.advanceTimersByTimeAsync(15_000);
    await expect(all).resolves.toBeUndefined();
  });

  it('forgets unmounted handlers', async () => {
    const fn = jest.fn();
    const h = await renderHook(() => useOnRefresh(fn));
    await h.unmount();
    await refreshAll();
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('live hooks', () => {
  let appState: (s: AppStateStatus) => void;
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
      appState = fn as (s: AppStateStatus) => void;
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
  });

  it('useNow ticks while active, stops in the background', async () => {
    const { result } = await renderHook(() => useNow(1000, true));
    await act(() => jest.advanceTimersByTimeAsync(3000));
    expect(result.current).toBe(1_003_000);
    await act(async () => appState('background'));
    await act(() => jest.advanceTimersByTimeAsync(5000));
    expect(result.current).toBe(1_003_000);
    await act(async () => appState('active'));
    expect(result.current).toBe(1_008_000);
  });

  it('useNow does not tick while inactive (screen not focused)', async () => {
    const { result } = await renderHook(() => useNow(1000, false));
    await act(() => jest.advanceTimersByTimeAsync(3000));
    expect(result.current).toBe(1_000_000);
  });

  it('useAttendance polls every 30 s while active and reports errors', async () => {
    let n = 0;
    const fetch = mockFetch(() =>
      n++ === 1 ? new Response('', { status: 500 }) : json({ lieux: [{ libelle: 'R', repas: n }] }),
    );
    const { result } = await renderHook(() => useAttendance('13-31-9', true));
    await act(() => flush());
    expect(result.current).toMatchObject({ attendance: { count: 1 }, error: null });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
      await flush();
    });
    expect(result.current.error).toContain('500');
    expect(result.current.attendance).toMatchObject({ count: 1 }); // keeps the last value
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
      await flush();
    });
    expect(result.current).toMatchObject({ attendance: { count: 3 }, error: null });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('useAttendance fetches nothing without a restaurant or while inactive', async () => {
    const fetch = mockFetch(() => json({}));
    await renderHook(() => useAttendance(null, true));
    await renderHook(() => useAttendance('13-31-9', false));
    await act(() => jest.advanceTimersByTimeAsync(20_000));
    expect(fetch).not.toHaveBeenCalled();
  });
});
