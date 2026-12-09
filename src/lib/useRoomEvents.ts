import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useRetryWhileOffline } from './connectivity';
import { edt, UnauthorizedError, type RoomEvent } from './edt';
import { readOfflineRoom, saveOfflineRoom } from './offlineCache';

const CONCURRENCY = 6;
const NONE: string[] = [];

export type RoomEventsState = RoomEvent[] | 'error' | undefined; // undefined = loading

/**
 * Loads (and caches for the session) the events of the given rooms, a few at a
 * time. Each room's response covers the whole semester, so switching days
 * needs no further requests.
 *
 * `offlineCodes` (the pinned rooms, see offlineCache.ts): their saved copy is shown at once while they download,
 * each download is saved on the device, and when one fails the copy stays (`savedAt(code)` then says since when)
 * and it is tried again as soon as the network comes back (`offline` is true meanwhile).
 */
export function useRoomEvents(
  token: string,
  codes: string[],
  onUnauthorized: () => void,
  { offlineCodes = NONE }: { offlineCodes?: string[] } = {},
) {
  const cache = useRef(new Map<string, RoomEvent[] | 'error'>());
  /** Rooms shown from their saved copy → when it was downloaded. */
  const stale = useRef(new Map<string, number>());
  /** Rooms whose last download failed for lack of network (not the session). */
  const failed = useRef(new Set<string>());
  const inflight = useRef(new Set<string>());
  const [offline, setOffline] = useState(false);
  /** A `refresh` is running (until every room has answered). */
  const [refreshing, setRefreshing] = useState(false);
  // Not an effect dependency: a new function on each render must not download everything again.
  const unauthorized = useRef(onUnauthorized);
  useEffect(() => {
    unauthorized.current = onUnauthorized;
  });
  const [version, bump] = useReducer((x: number) => x + 1, 0);
  const [reloads, reload] = useReducer((x: number) => x + 1, 0);
  const key = codes.join('\n');
  const offlineKey = offlineCodes.join('\n');
  // One shared token check, so a burst of 401s triggers a single verification.
  const verifying = useRef<Promise<boolean> | null>(null);

  // Rooms that failed with the previous token (e.g. it had expired and was renewed): retry them.
  const lastToken = useRef(token);

  /** Downloads one room (keeping what is shown when that fails). Resolves to false when the session is over. */
  const load = useCallback(
    async (code: string): Promise<boolean> => {
      const keep = offlineKey.split('\n').filter(Boolean);
      const kept = keep.includes(code);
      inflight.current.add(code);
      try {
        if (kept && !cache.current.has(code)) {
          const saved = await readOfflineRoom(code);
          if (saved && !cache.current.has(code)) {
            cache.current.set(code, saved.data);
            stale.current.set(code, saved.savedAt);
            bump();
          }
        }
        const events = await edt.getRoomEvents(token, code);
        cache.current.set(code, events);
        stale.current.delete(code);
        failed.current.delete(code);
        if (kept) saveOfflineRoom(code, events, keep);
        return true;
      } catch (e) {
        if (!cache.current.has(code)) cache.current.set(code, 'error');
        if (!(e instanceof UnauthorizedError)) {
          failed.current.add(code);
          return true;
        }
        if (__DEV__) console.warn(`[rooms] ${e.message}; checking whether the session is still valid`);
        verifying.current ??= edt.isTokenValid(token).finally(() => {
          verifying.current = null;
        });
        return await verifying.current;
      } finally {
        inflight.current.delete(code);
        bump();
      }
    },
    [token, offlineKey],
  );

  const someOffline = useCallback(() => {
    const keep = new Set(offlineKey.split('\n'));
    return key.split('\n').some((c) => keep.has(c) && failed.current.has(c));
  }, [key, offlineKey]);

  useEffect(() => {
    let cancelled = false;
    if (lastToken.current !== token) {
      lastToken.current = token;
      for (const [code, v] of cache.current) if (v === 'error') cache.current.delete(code);
    }
    const keep = new Set(offlineKey.split('\n'));
    const queue = key
      .split('\n')
      .filter((c) => c && (!cache.current.has(c) || (keep.has(c) && failed.current.has(c))) && !inflight.current.has(c));
    let next = 0;

    const worker = async () => {
      while (!cancelled && next < queue.length) {
        if (!(await load(queue[next++]))) {
          if (cancelled) return; // another worker already reported it (or the effect ended)
          cancelled = true;
          unauthorized.current();
          return;
        }
      }
    };
    Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(() => {
      if (!cancelled) setOffline(someOffline());
    });

    return () => {
      cancelled = true;
    };
  }, [token, key, offlineKey, reloads, load, someOffline]);

  useRetryWhileOffline(offline, reload);

  const get = useCallback((code: string): RoomEventsState => cache.current.get(code), []);
  /** When the saved copy shown was downloaded, if downloading the room again failed. */
  const savedAt = useCallback(
    (code: string): number | undefined => (failed.current.has(code) ? stale.current.get(code) : undefined),
    [],
  );

  /** Downloads every room again, keeping what is shown meanwhile (and on failure). */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    const queue = key.split('\n').filter(Boolean);
    let next = 0;
    let stopped = false;
    const worker = async () => {
      while (!stopped && next < queue.length) {
        if (!(await load(queue[next++])) && !stopped) {
          stopped = true;
          unauthorized.current();
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setOffline(someOffline());
    setRefreshing(false);
  }, [key, load, someOffline]);

  return { get, savedAt, version, offline, refresh, refreshing };
}
