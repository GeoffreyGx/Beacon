// In-memory keychain (see jest.config.js). `__store` is the backing map: tests can inspect or seed it,
// and it is cleared before each test (tests/setup.ts).
// On globalThis so that modules loaded with jest.isolateModules() share the same keychain.
const g = globalThis as { __mockKeychain?: Map<string, string> };
export const __store = (g.__mockKeychain ??= new Map<string, string>());

export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 'WHEN_UNLOCKED_THIS_DEVICE_ONLY';
export type SecureStoreOptions = { keychainAccessible?: string };

export const getItemAsync = jest.fn(async (key: string) => __store.get(key) ?? null);
export const setItemAsync = jest.fn(async (key: string, value: string) => {
  __store.set(key, value);
});
export const deleteItemAsync = jest.fn(async (key: string) => {
  __store.delete(key);
});
