// `expo/fetch` → the global fetch, which tests replace with `mockFetch()` (tests/helpers.ts).
export const fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args);
