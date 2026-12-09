import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { flush } from '../../../tests/helpers';
import { createPoller } from '../poller';

let appState: (s: AppStateStatus) => void = () => {};
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'], now: 1_000_000 });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
    appState = fn as (s: AppStateStatus) => void;
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
});
const tick = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
    await flush();
  });

describe('createPoller', () => {
  it('shares one request per key between the components watching it', async () => {
    let n = 0;
    const fetcher = jest.fn(async (key: string) => `${key}${++n}`);
    const { usePolled } = createPoller(fetcher, 30_000);
    const a = await renderHook(() => usePolled('x', true));
    const b = await renderHook(() => usePolled('x', true));
    await act(() => flush());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(a.result.current.value).toBe('x1');
    expect(b.result.current.value).toBe('x1');
    await tick(30_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(b.result.current.value).toBe('x2');
    await a.unmount();
    await tick(30_000);
    expect(fetcher).toHaveBeenCalledTimes(3); // b still watches
    await b.unmount();
    await tick(90_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('pauses in the background and catches up back in the foreground', async () => {
    const fetcher = jest.fn(async () => 1);
    const { usePolled } = createPoller(fetcher, 30_000);
    await renderHook(() => usePolled('x', true));
    await act(() => flush());
    await act(async () => appState('background'));
    await tick(120_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => appState('active'));
    await act(() => flush());
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('keeps the last value with an error, and drops a much older one when watched again', async () => {
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error('down'))
      .mockReturnValue(new Promise(() => {}));
    const { usePolled } = createPoller(fetcher as (k: string) => Promise<number>, 30_000);
    const a = await renderHook(() => usePolled('x', true));
    await act(() => flush());
    await tick(30_000);
    expect(a.result.current).toEqual({ value: 1, error: 'down' });
    await a.unmount();
    await tick(10 * 60_000);
    const b = await renderHook(() => usePolled('x', true));
    expect(b.result.current).toEqual({ value: null, error: null });
  });

  it('polls nothing while inactive or without a key', async () => {
    const fetcher = jest.fn(async () => 1);
    const { usePolled } = createPoller(fetcher, 30_000);
    await renderHook(() => usePolled('x', false));
    await renderHook(() => usePolled(null, true));
    await tick(60_000);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
