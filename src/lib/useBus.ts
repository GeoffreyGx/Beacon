// Hooks for the bus timetable (cached on disk, refreshed every few days) and
// the realtime feed (polled every 30 s while `active`). The timetable includes the
// ZOU! coaches (zou.ts) once they are cached.
import { useEffect, useMemo, useState } from 'react';
import { loadTimetable, realtimeMismatch, type Timetable } from './bus';
import { loadZouTimetable, useLoadedZou, withZou } from './zou';
import { fetchRealtime, type RealtimeFeed } from './gtfsRt';
import { useOnRefresh } from './refresh';
import { createPoller } from './poller';

const RT_REFRESH_MS = 30_000;

/**
 * ORIZO timetable merged with the ZOU! one when it is cached. `rt`: the realtime feed shown with it; one that matches
 * no cached trip re-downloads the timetable. `zou`: the user needs the ZOU! coaches (journey planner, stop picker):
 * download them if they aren't cached yet (≈16 MB, see zou.ts); `zouError` / `zouLoading` then tell how it went.
 * `retryZou`: the user opened something that needs them, so try again even just after a failure.
 */
export function useTimetable(
  active: boolean,
  rt: RealtimeFeed | null = null,
  { zou: wantZou = false, retryZou = false }: { zou?: boolean; retryZou?: boolean } = {},
) {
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
  const zou = useZouTimetable(active, wantZou, retryZou);
  const merged = useMemo(() => timetable && withZou(timetable, zou.timetable), [timetable, zou.timetable]);
  return { timetable: merged, error, zouError: zou.error, zouLoading: zou.loading };
}

/**
 * ZOU! timetable (null until loaded or when not cached), downloaded if missing when `fetchIfMissing`. It is shared:
 * whichever screen gets it, every screen has it.
 */
export function useZouTimetable(active: boolean, fetchIfMissing: boolean, retry = false) {
  const timetable = useLoadedZou();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    loadZouTimetable({ fetchIfMissing, retry })
      .then(() => !cancelled && setError(null))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [active, fetchIfMissing, retry]);
  // Pull to refresh: try a failed download again.
  useOnRefresh(() => {
    if (!active || !fetchIfMissing || timetable || !error) return;
    return loadZouTimetable({ fetchIfMissing, retry: true }).then(
      () => setError(null),
      () => {},
    );
  });
  // Downloading: only shown when the user asked for ZOU! (it can take a while).
  const failed = timetable ? null : error;
  return { timetable, error: failed, loading: active && fetchIfMissing && !timetable && !failed };
}

// One poll of the feed for every screen showing buses (the now bar and the bus widget share it).
const realtime = createPoller(() => fetchRealtime(), RT_REFRESH_MS);

/** Latest realtime feed, or null if unavailable (then show the timetable). */
export function useRealtime(active: boolean): RealtimeFeed | null {
  const { value, error } = realtime.usePolled('feed', active);
  return error ? null : value;
}
