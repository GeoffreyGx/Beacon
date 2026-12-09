// Live-updating hooks: a ticking clock, Crous attendance and library occupancy
// polling, all paused while inactive (screen not focused, app in background).
// The counts change slowly: 30 s keeps them live without keeping the phone's radio awake.
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { fetchAttendance } from './crous';
import { fetchLibrary } from './libraries';
import { createPoller } from './poller';

export const CROUS_REFRESH_MS = 30_000;
export const LIBRARY_REFRESH_MS = 30_000;

/** Re-renders every `ms` while `active` and the app is in the foreground. */
export function useNow(ms: number, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    let id: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      setNow(Date.now());
      id ??= setInterval(() => setNow(Date.now()), ms);
    };
    const stop = () => {
      if (id) clearInterval(id);
      id = undefined;
    };
    start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => {
      stop();
      sub.remove();
    };
  }, [ms, active]);
  return now;
}

// One shared poller per source (see poller.ts): the now bar and the widgets showing the same place share it.
const crous = createPoller(fetchAttendance, CROUS_REFRESH_MS);
const libraries = createPoller(fetchLibrary, LIBRARY_REFRESH_MS);

/** Crous attendance for `restoId`, polled every 30 s while `active`. */
export function useAttendance(restoId: string | null, active: boolean) {
  const { value, error } = crous.usePolled(restoId, active);
  return { attendance: value, error };
}

/** Opening status and occupancy of library `id` (Affluences), polled every 30 s while `active`. */
export function useLibrary(id: string, active: boolean) {
  const { value, error } = libraries.usePolled(id, active);
  return { status: value, error };
}
