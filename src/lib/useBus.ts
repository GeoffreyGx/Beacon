// Hooks for the bus timetable (cached on disk, refreshed every few days) and
// the realtime feed (polled every 30 s while `active`).
import { useEffect, useState } from 'react';
import { loadTimetable, realtimeMismatch, type Timetable } from './bus';
import { fetchRealtime, type RealtimeFeed } from './gtfsRt';
import { useOnRefresh } from './refresh';
import { createPoller } from './poller';

const RT_REFRESH_MS = 30_000;

/** `rt`: the realtime feed shown with it; one that matches no cached trip re-downloads the timetable. */
export function useTimetable(active: boolean, rt: RealtimeFeed | null = null) {
  const [timetable, setTimetable] = useState<Timetable | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    loadTimetable()
      .then((tt) => !cancelled && setTimetable(tt))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [active]);
  // A new timetable renews the trip IDs: the cached one then matches no realtime update (scheduled times only).
  const mismatch = !!timetable && realtimeMismatch(timetable, rt);
  useEffect(() => {
    if (!active || !mismatch) return;
    let cancelled = false;
    loadTimetable({ outdated: true })
      .then((tt) => !cancelled && setTimetable(tt))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, mismatch]);
  // Pull to refresh: only retry when it failed (the timetable is cached and changes every few days).
  useOnRefresh(() => {
    if (!active || !error) return;
    return loadTimetable().then(
      (tt) => {
        setTimetable(tt);
        setError(null);
      },
      () => {},
    );
  });
  return { timetable, error };
}

// One poll of the feed for every screen showing buses (the now bar and the bus widget share it).
const realtime = createPoller(() => fetchRealtime(), RT_REFRESH_MS);

/** Latest realtime feed, or null if unavailable (then show the timetable). */
export function useRealtime(active: boolean): RealtimeFeed | null {
  const { value, error } = realtime.usePolled('feed', active);
  return error ? null : value;
}
