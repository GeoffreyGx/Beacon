// In-memory expo-network, see jest.config.js: `__emit(state)` plays a connectivity change to the listeners.
type NetworkState = { isConnected?: boolean; isInternetReachable?: boolean; type?: string };

const g = globalThis as { __mockNetworkListeners?: Set<(s: NetworkState) => void> };
const listeners = (g.__mockNetworkListeners ??= new Set());

export function addNetworkStateListener(listener: (s: NetworkState) => void) {
  listeners.add(listener);
  return { remove: () => listeners.delete(listener) };
}

export async function getNetworkStateAsync(): Promise<NetworkState> {
  return { isConnected: true, isInternetReachable: true, type: 'WIFI' };
}

export function __emit(state: NetworkState) {
  for (const l of [...listeners]) l(state);
}

export const __listenerCount = () => listeners.size;
