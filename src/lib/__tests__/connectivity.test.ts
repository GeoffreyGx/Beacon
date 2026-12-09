import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { __emit, __listenerCount } from 'expo-network';
import { RETRY_MS, useRetryWhileOffline } from '../connectivity';

describe('useRetryWhileOffline', () => {
  it('does nothing while inactive', async () => {
    const retry = jest.fn();
    await renderHook(() => useRetryWhileOffline(false, retry));
    expect(__listenerCount()).toBe(0);
    await act(async () => __emit({ isConnected: true, isInternetReachable: true }));
    expect(retry).not.toHaveBeenCalled();
  });

  it('retries when the network comes back, not when it goes away', async () => {
    const retry = jest.fn();
    const { rerender } = await renderHook(({ active }: { active: boolean }) => useRetryWhileOffline(active, retry), {
      initialProps: { active: true },
    });
    await act(async () => __emit({ isConnected: false, isInternetReachable: false }));
    await act(async () => __emit({ isConnected: true, isInternetReachable: false }));
    expect(retry).not.toHaveBeenCalled();
    await act(async () => __emit({ isConnected: true, isInternetReachable: true }));
    expect(retry).toHaveBeenCalledTimes(1);
    await rerender({ active: false });
    expect(__listenerCount()).toBe(0);
  });

  it('retries back in the foreground and periodically while in it', async () => {
    jest.useFakeTimers();
    let onChange: ((s: string) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
      onChange = cb as (s: string) => void;
      return { remove } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    const retry = jest.fn();
    const { unmount } = await renderHook(() => useRetryWhileOffline(true, retry));
    await act(async () => onChange?.('active'));
    expect(retry).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(RETRY_MS));
    expect(retry).toHaveBeenCalledTimes(2);
    Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
    await act(async () => jest.advanceTimersByTime(RETRY_MS));
    expect(retry).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
    await unmount();
    expect(remove).toHaveBeenCalled();
  });
});
