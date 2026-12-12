// The user's personal timetables, shared by "Mon EDT" and the home widgets.
// The user picks one of their favoris (saved per device; default = the
// favori marked `defaut`); events are loaded per favori and cached.
// Each load of the watched timetable (edtWatch.ts: the one picked in Réglages → Notifications, else the one
// shown) is reported to edtChanges.ts (change history, home alert, export link for the background check). The
// watched timetable is fetched too when it isn't the one shown. Both are fetched again when the app comes back
// after a while.
// Offline (offlineCache.ts): the favoris and the timetables last shown are saved on the device and shown at
// once at launch, then replaced by the download. A download that fails for lack of network keeps the saved
// copy on screen (`sync: 'offline'`) and is tried again as soon as the network comes back (connectivity.ts).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { edt, UnauthorizedError, type Favori, type RoomEvent, type Timetable } from './edt';
import { useRetryWhileOffline } from './connectivity';
import { timetableLoaded } from './edtChanges';
import { reloadChangeHistory } from './edtHistory';
import { loadWatchPref, NO_FAVORI, publishFavoris, resolveWatchKey, useWatchState } from './edtWatch';
import { isHoliday, isTravelTime, isWeekendEvent } from './events';
import { readOfflineTimetables, saveOfflineFavoris, saveOfflineTimetable } from './offlineCache';
import { getPref, setPref } from './prefs';
import { useOnRefresh } from './refresh';
import { useSession } from './sessionContext';
import { t } from './i18n';

/**
 * Where the timetable shown comes from: downloaded ('fresh'), the offline copy while the download runs
 * ('updating'), or the offline copy because the last download failed ('offline', tried again on reconnect).
 */
export type SyncState = 'fresh' | 'updating' | 'offline';

type Entry = { events: RoomEvent[]; /** When it was downloaded (epoch ms). */ savedAt: number; fresh: boolean };

type PersonalData = {
  favoris: Favori[] | null;
  /** The favori currently displayed (null until favoris are loaded, or if the user has none). */
  selected: Favori | null;
  selectFavori: (id: number) => void;
  /** Classes of the selected timetable ("Temps de déplacement" slots and "Férié" markers removed). */
  events: RoomEvent[] | null;
  /** The "Temps de déplacement" slots, kept apart for the now bar. */
  travel: RoomEvent[] | null;
  /** The "Férié" (public holiday) markers, kept apart for the now bar. */
  holidays: RoomEvent[] | null;
  error: string | null;
  loading: boolean;
  sync: SyncState;
  /** When the timetable shown was downloaded (epoch ms); null while there is none. */
  savedAt: number | null;
  /** Downloads everything again, keeping what is shown meanwhile. */
  reload: () => void;
  /** A `reload` is running. */
  refreshing: boolean;
};

const PersonalDataContext = createContext<PersonalData | null>(null);

const PREF_KEY = 'favori_id';
/** Back from the background after this long: fetch the timetable again. */
const RESUME_REFRESH_MS = 5 * 60_000;

/** The default favori (the one marked `defaut`, else the first). */
export const defaultFavori = (favoris: Favori[] | null) => favoris?.find((f) => f.defaut) ?? favoris?.[0];

const fetchTimetable = (token: string, key: number): Promise<Timetable> =>
  key === NO_FAVORI ? edt.getPersonalEvents(token) : edt.getFavoriEvents(token, key);

export function PersonalDataProvider({ children }: { children: ReactNode }) {
  const { token, expire } = useSession();
  const [favoris, setFavoris] = useState<Favori[] | null>(null);
  // undefined = preference not read yet (wait for it, to avoid loading the default first).
  const [storedId, setStoredId] = useState<number | null | undefined>(undefined);
  const [favorisFresh, setFavorisFresh] = useState(false);
  const [cache, setCache] = useState<Record<number, Entry>>({});
  // The offline copy has been read (downloads wait for it, to tell "no data" from "offline copy shown").
  const [diskRead, setDiskRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last download failed for a reason other than the session (network…): tried again on reconnect.
  const [favorisFailed, setFavorisFailed] = useState(false);
  const [timetableFailed, setTimetableFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [reloads, setReloads] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const fail = useCallback(
    async (e: unknown) => {
      if (token && e instanceof UnauthorizedError && !(await edt.isTokenValid(token))) {
        // Renews the token (effects re-run with it) or logs out; false = couldn't reach CAS.
        if (!(await expire())) setError(t('session.renewFailed'));
      } else setError(e instanceof Error ? e.message : String(e));
    },
    [token, expire],
  );

  // Read in the callbacks below, without making the effects run again on every change.
  const favorisRef = useRef(favoris);
  const cacheRef = useRef(cache);
  useEffect(() => {
    favorisRef.current = favoris;
    cacheRef.current = cache;
  });

  /** A failed download: the session → `fail`; anything else keeps the offline copy, if any, and retries. */
  const failed = useCallback(
    (e: unknown, setFailed: (v: boolean) => void, haveData: boolean) => {
      if (e instanceof UnauthorizedError) return fail(e);
      if (__DEV__) console.warn('[personalData] download failed:', e instanceof Error ? e.message : e);
      setFailed(true);
      if (!haveData) setError(e instanceof Error ? e.message : String(e));
    },
    [fail],
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    readOfflineTimetables().then((saved) => {
      if (cancelled) return;
      if (saved.favoris) setFavoris((f) => f ?? saved.favoris!.data);
      setCache((c) => {
        const next = { ...c };
        for (const [k, s] of Object.entries(saved.timetables))
          next[Number(k)] ??= { events: s.data, savedAt: s.savedAt, fresh: false };
        return next;
      });
      setDiskRead(true);
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    getPref(PREF_KEY).then((v) => setStoredId(v && /^\d+$/.test(v) ? Number(v) : null));
    loadWatchPref();
  }, []);
  const { pref: watchPref } = useWatchState();

  // Réglages (outside the tabs) lists them to pick the watched timetable.
  useEffect(() => {
    publishFavoris(favoris);
  }, [favoris]);

  useEffect(() => {
    if (!token || !diskRead || favorisFresh) return;
    let cancelled = false;
    edt
      .getFavoris(token)
      .then((f) => {
        if (cancelled) return;
        setFavoris(f);
        setFavorisFresh(true);
        setFavorisFailed(false);
        setError(null);
        saveOfflineFavoris(f);
      })
      .catch((e) => {
        if (cancelled) return;
        setRefreshing(false);
        failed(e, setFavorisFailed, favorisRef.current !== null);
      });
    return () => {
      cancelled = true;
    };
    // `reloads`: a reload while the download already failed (nothing else changes) must try again.
  }, [token, diskRead, favorisFresh, attempt, reloads, failed]);

  const selected = useMemo(
    () => (favoris ? (favoris.find((f) => f.id === storedId) ?? defaultFavori(favoris) ?? null) : null),
    [favoris, storedId],
  );
  const key = favoris === null || storedId === undefined ? null : (selected?.id ?? NO_FAVORI);
  const watchKey = resolveWatchKey(watchPref, favoris, key);
  // Read in the effects below without making them run again on every change of the choice.
  const watchKeyRef = useRef(watchKey);
  useEffect(() => {
    watchKeyRef.current = watchKey;
  });

  const shownFresh = key !== null && !!cache[key]?.fresh;
  const fetched = useCallback((k: number, tt: Timetable) => {
    setCache((c) => ({ ...c, [k]: { events: tt.events, savedAt: Date.now(), fresh: true } }));
    setTimetableFailed(false);
    setError(null);
    saveOfflineTimetable(k, tt.events);
    if (k === watchKeyRef.current) timetableLoaded(k, tt);
  }, []);

  useEffect(() => {
    if (!token || key === null || !diskRead || shownFresh) return;
    let cancelled = false;
    fetchTimetable(token, key)
      .then((tt) => {
        if (cancelled) return;
        setRefreshing(false);
        fetched(key, tt);
      })
      .catch((e) => {
        if (cancelled) return;
        setRefreshing(false);
        failed(e, setTimetableFailed, !!cacheRef.current[key]);
      });
    return () => {
      cancelled = true;
    };
  }, [token, key, diskRead, shownFresh, attempt, reloads, fetched, failed]);

  useRetryWhileOffline(!!token && (favorisFailed || timetableFailed), () => setAttempt((n) => n + 1));

  // The watched timetable when it isn't the one shown (or right after the user picked it): fetched for the
  // change detection only.
  const loadWatched = useCallback(
    async (evenIfShown = false) => {
      const w = watchKeyRef.current;
      if (!token || w === null || (w === key && !evenIfShown)) return;
      try {
        timetableLoaded(w, await fetchTimetable(token, w));
      } catch (e) {
        if (__DEV__) console.warn('[personalData] could not load the watched timetable:', e);
      }
    },
    [token, key],
  );
  // A new choice in Réglages: load it even if it's the one shown (already cached, so not fetched again), to
  // start its snapshot and link at once. A change of the shown timetable is handled by its own load.
  const previousPref = useRef(watchPref);
  useEffect(() => {
    const picked = previousPref.current !== undefined && previousPref.current !== watchPref;
    previousPref.current = watchPref;
    if (watchKey !== null && (watchKey !== key || picked)) loadWatched(picked);
  }, [watchPref, watchKey, key, loadWatched, reloads]);

  const selectFavori = useCallback((id: number) => {
    setStoredId(id);
    setError(null);
    setTimetableFailed(false);
    setPref(PREF_KEY, String(id));
  }, []);

  // Pull to refresh (home): replaces the data once it has arrived; other favoris are fetched again when picked.
  const refresh = async () => {
    if (!token || key === null) return;
    try {
      const [f, tt] = await Promise.all([edt.getFavoris(token), fetchTimetable(token, key), loadWatched()]);
      setFavoris(f);
      setFavorisFresh(true);
      setFavorisFailed(false);
      saveOfflineFavoris(f);
      // The other timetables are fetched again when picked (their copy is shown meanwhile).
      setCache((c) => Object.fromEntries(Object.entries(c).map(([k, e]) => [k, { ...e, fresh: false }])));
      fetched(key, tt);
    } catch (e) {
      await failed(e, setTimetableFailed, !!cacheRef.current[key]);
    }
  };
  useOnRefresh(refresh);

  // Coming back: the background check may have recorded changes meanwhile; after a while, fetch the
  // timetable again so the changes made meanwhile are detected.
  const latestRefresh = useRef(refresh);
  useEffect(() => {
    latestRefresh.current = refresh;
  });
  useEffect(() => {
    let leftAt: number | null = null;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') leftAt = Date.now();
      else if (state === 'active' && leftAt !== null) {
        reloadChangeHistory();
        if (Date.now() - leftAt > RESUME_REFRESH_MS) latestRefresh.current();
        leftAt = null;
      }
    });
    return () => sub.remove();
  }, []);

  // The failure flags stay until a download succeeds: offline, the notice stays up while the retry runs.
  const reload = useCallback(() => {
    setFavorisFresh(false);
    setCache((c) => Object.fromEntries(Object.entries(c).map(([k, e]) => [k, { ...e, fresh: false }])));
    setRefreshing(true);
    setReloads((n) => n + 1);
  }, []);

  const entry = key === null ? undefined : cache[key];
  const raw = entry?.events ?? null;
  const savedAt = entry?.savedAt ?? null;
  const sync: SyncState = !entry ? 'fresh' : timetableFailed ? 'offline' : entry.fresh ? 'fresh' : 'updating';
  const { events, travel, holidays } = useMemo(
    () =>
      raw
        ? {
            // Weekend classes are planning software mistakes (the university is closed): not shown anywhere.
            events: raw.filter((e) => !isTravelTime(e) && !isHoliday(e) && !isWeekendEvent(e)),
            travel: raw.filter(isTravelTime),
            holidays: raw.filter(isHoliday),
          }
        : { events: null, travel: null, holidays: null },
    [raw],
  );
  const value = useMemo(
    () => ({
      favoris,
      selected,
      selectFavori,
      events,
      travel,
      holidays,
      error,
      loading: !events && !error,
      sync,
      savedAt,
      reload,
      refreshing,
    }),
    [favoris, selected, selectFavori, events, travel, holidays, error, sync, savedAt, reload, refreshing],
  );
  return <PersonalDataContext.Provider value={value}>{children}</PersonalDataContext.Provider>;
}

export function usePersonalData(): PersonalData {
  const v = useContext(PersonalDataContext);
  if (!v) throw new Error('usePersonalData must be used inside <PersonalDataProvider>');
  return v;
}
