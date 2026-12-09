// Retrying a download that failed for lack of network (offline copy shown meanwhile, see offlineCache.ts).
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';

/**
 * While in the foreground, how often to try again even without a connectivity change: on a weak campus
 * signal the phone stays "connected" while requests fail.
 */
export const RETRY_MS = 30_000;

/**
 * While `active`, calls `retry` as soon as the network comes back, when the app returns to the foreground,
 * and every RETRY_MS while it is in the foreground.
 */
export function useRetryWhileOffline(active: boolean, retry: () => void) {
  const latest = useRef(retry);
  useEffect(() => {
    latest.current = retry;
  });

  useEffect(() => {
    if (!active) return;
    const run = () => latest.current();
    const network = Network.addNetworkStateListener((s) => {
      if (s.isConnected && s.isInternetReachable !== false) run();
    });
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') run();
    }, RETRY_MS);
    return () => {
      network.remove();
      app.remove();
      clearInterval(timer);
    };
  }, [active]);
}
