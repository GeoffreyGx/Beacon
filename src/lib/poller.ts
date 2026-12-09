// Shared polling: one request per key every `ms`, however many components show it (the now bar and a widget
// showing the same restaurant share one request), only while one of them is active and the app is in the
// foreground. Every request keeps the phone's radio awake for a while: polling less and once saves battery
// and heat, which matters on low-end phones.
import { useCallback, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { useOnRefresh } from './refresh';

export type Polled<T> = { value: T | null; error: string | null };

type Entry<T> = {
  state: Polled<T>;
  listeners: Set<() => void>;
  fetchedAt: number;
  inflight: Promise<void> | null;
  timer?: ReturnType<typeof setInterval>;
};

const EMPTY: Polled<never> = { value: null, error: null };
const message = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Polls `fetcher(key)` every `ms` for the keys someone is watching (`usePolled`). */
export function createPoller<T>(fetcher: (key: string) => Promise<T>, ms: number) {
  const entries = new Map<string, Entry<T>>();
  let foreground = AppState.currentState !== 'background';
  let appSub: { remove: () => void } | null = null;

  const entry = (key: string) => {
    let e = entries.get(key);
    if (!e) entries.set(key, (e = { state: EMPTY, listeners: new Set(), fetchedAt: 0, inflight: null }));
    return e;
  };

  const load = (key: string) => {
    const e = entry(key);
    e.inflight ??= fetcher(key)
      .then(
        (value) => {
          e.state = { value, error: null };
        },
        (err) => {
          // The last value stays shown with the error (as before a failed poll).
          e.state = { value: e.state.value, error: message(err) };
        },
      )
      .finally(() => {
        e.fetchedAt = Date.now();
        e.inflight = null;
        for (const l of e.listeners) l();
      });
    return e.inflight;
  };

  const start = (key: string) => {
    const e = entry(key);
    if (e.timer || !foreground) return;
    const age = Date.now() - e.fetchedAt;
    // Much too old to show while the new value comes (e.g. yesterday's attendance).
    if (age > 4 * ms && e.state !== EMPTY) {
      e.state = EMPTY;
      for (const l of e.listeners) l();
    }
    if (age >= ms) load(key);
    e.timer = setInterval(() => load(key), ms);
  };

  const stop = (key: string) => {
    const e = entries.get(key);
    if (e?.timer) clearInterval(e.timer);
    if (e) e.timer = undefined;
  };

  const onAppState = (s: string) => {
    const was = foreground;
    foreground = s !== 'background';
    if (was === foreground) return;
    for (const [key, e] of entries) if (e.listeners.size) (foreground ? start : stop)(key);
  };

  const subscribe = (key: string, listener: () => void) => {
    appSub ??= AppState.addEventListener('change', onAppState);
    const e = entry(key);
    e.listeners.add(listener);
    if (e.listeners.size === 1) start(key);
    return () => {
      e.listeners.delete(listener);
      if (!e.listeners.size) stop(key);
    };
  };

  /** The latest value for `key` (null until it arrives) and the last error; polled while `active`. */
  function usePolled(key: string | null, active: boolean): Polled<T> {
    const watching = active && key ? key : null;
    const sub = useCallback((listener: () => void) => (watching ? subscribe(watching, listener) : () => {}), [watching]);
    const snapshot = () => (key ? (entries.get(key)?.state ?? EMPTY) : EMPTY);
    const state = useSyncExternalStore(sub, snapshot, snapshot);
    // Pull to refresh: a new request now (shared with the other watchers).
    useOnRefresh(() => (watching ? load(watching) : undefined));
    return state;
  }

  return { usePolled, load };
}
