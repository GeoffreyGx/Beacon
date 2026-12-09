// Types of the test-only exports of the in-memory mocks (tests/mocks/), which jest.config.js maps onto
// these packages. They only exist under Jest: app code must never use them.
import 'expo-file-system';
import 'expo-network';
import 'expo-secure-store';

declare module 'expo-secure-store' {
  /** In-memory keychain of the mock (cleared before each test). */
  export const __store: Map<string, string>;
}

declare module 'expo-file-system' {
  /** In-memory files of the mock: URI → bytes (cleared before each test). */
  export const __files: Map<string, Uint8Array>;
  /** Directories created in the mock. */
  export const __dirs: Set<string>;
}

declare module 'expo-network' {
  /** Plays a connectivity change to the listeners of the mock. */
  export function __emit(state: NetworkState): void;
  /** Number of listeners subscribed. */
  export function __listenerCount(): number;
}
