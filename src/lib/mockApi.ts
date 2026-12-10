// Development builds only: send the university and Izly requests to a mock server (tests/mock-api/, Mockoon)
// instead of the real services, to test without an account or without touching the real servers.
// Turned on from the onboarding ("Use mock API") or Réglages → Développement; switching signs out.
//
// The mock serves each real host under its own prefix, the path being kept:
//   https://cas.univ-avignon.fr/cas/login?service=… → <mock>/cas/cas/login?service=…
// `apiUrl()` does that rewrite for every request and WebView of those hosts (other services, the Beacon
// server, GitHub, buses, Crous, libraries… are unchanged). The mock still answers with the real URLs
// where the app expects them (CAS redirects to the real service with the ticket), so the rest of the
// code doesn't change.
//
// Release builds: `__DEV__` is false, so `apiUrl()` returns the real URL and the setting is never read.
import { useEffect } from 'react';
import Constants from 'expo-constants';
import { hostOf } from './http';
import { getPref, setPref } from './prefs';
import { createStore } from './store';

/** Real host → path prefix on the mock. Same table as scripts/gen-mock-api.mjs (see tests/mock-api/). */
export const MOCK_PREFIXES: Readonly<Record<string, string>> = {
  'edt-api.univ-avignon.fr': 'edt-api',
  'cas.univ-avignon.fr': 'cas',
  'backend-mobile.univ-avignon.fr': 'backend-mobile',
  'mon-espace.izly.fr': 'izly',
};

/** Port of the Mockoon environment (tests/mock-api/beacon.mockoon.json). */
export const MOCK_PORT = 3001;

const PREF_KEY = 'mock_api_url';

/** `url`: mock origin, null = real services. `loaded`: the setting has been read (always true in release). */
const store = createStore<{ url: string | null; loaded: boolean }>({ url: null, loaded: !__DEV__ });

let loading: Promise<void> | null = null;
/** Reads the saved setting (dev builds). The root layout waits for it before any request is made. */
export function loadMockApi(): Promise<void> {
  if (!__DEV__) return Promise.resolve();
  loading ??= getPref(PREF_KEY)
    .then((v) => store.set({ url: normalizeMockUrl(v ?? ''), loaded: true }))
    .catch(() => store.set({ loaded: true }));
  return loading;
}

export function useMockApi(): { url: string | null; loaded: boolean } {
  useEffect(() => {
    loadMockApi();
  }, []);
  return store.useValue();
}

/** The mock origin in use, or null (always null in release builds). */
export const mockApiUrl = (): string | null => (__DEV__ ? store.get().url : null);

/** Turns the mock on (`url`) or off (null). Sign out first: tokens and sessions belong to one backend. */
export async function setMockApi(url: string | null) {
  if (!__DEV__) return;
  const next = url === null ? null : normalizeMockUrl(url);
  store.set({ url: next, loaded: true });
  await setPref(PREF_KEY, next ?? '');
}

/**
 * "http://192.168.1.10:3001/" → "http://192.168.1.10:3001": an http(s) origin, without path, query or
 * credentials (the mock's redirects are absolute paths such as /izly/). Null if it isn't one.
 */
export function normalizeMockUrl(input: string): string | null {
  const text = input.trim();
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    const u = new URL(text);
    if (!u.hostname || u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** The URL to request: on the mock when it's on and `url` is one of the mocked hosts, else `url` itself. */
export function apiUrl(url: string): string {
  if (!__DEV__) return url;
  const mock = store.get().url;
  if (!mock) return url;
  const m = /^https:\/\/([^/?#]+)(.*)$/.exec(url);
  const prefix = m && MOCK_PREFIXES[m[1].toLowerCase()];
  if (!prefix) return url;
  const rest = m[2] || '/';
  return `${mock}/${prefix}${rest.startsWith('/') ? rest : `/${rest}`}`;
}

/** Whether `url` is on the mock server in use (WebView guards accept its pages). */
export function isMockUrl(url: string): boolean {
  const mock = mockApiUrl();
  return !!mock && (url === mock || url.startsWith(`${mock}/`));
}

/** Host name a WebView shows for `realUrl` (the mock's when it's on): for the page scripts' host checks. */
export const pageHost = (realUrl: string) => hostOf(apiUrl(realUrl)) ?? '';

/**
 * Likely mock address in a development build: the computer serving the JS bundle (Metro), on the
 * mock's port. Empty when unknown.
 */
export function suggestedMockUrl(): string {
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  const host = hostUri.replace(/:\d+$/, '');
  return host ? `http://${host}:${MOCK_PORT}` : '';
}

/** Checks that `url` is the Beacon mock (GET /beacon-mock). Resolves to an error message, or null when it is. */
export async function probeMockApi(url: string, timeoutMs = 5000): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${url}/beacon-mock`, { signal: ctrl.signal });
    if (!res.ok) return `HTTP ${res.status}`;
    const info = (await res.json()) as { name?: unknown };
    return info?.name === 'Beacon mock API' ? null : 'not the Beacon mock';
  } catch (e) {
    return ctrl.signal.aborted ? 'timeout' : e instanceof Error ? e.message : String(e);
  } finally {
    clearTimeout(timer);
  }
}
