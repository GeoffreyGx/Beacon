// The user's personal timetables, shared by "Mon EDT" and the home widgets.
// The user picks one of their favoris (saved per device; default = the
// favori marked `defaut`); events are loaded per favori and cached.
// Each load of the watched timetable (edtWatch.ts: the one picked in Réglages → Notifications, else the one
// shown) is reported to edtChanges.ts (change history, home alert, export link for the background check). The
// watched timetable is fetched too when it isn't the one shown. Both are fetched again when the app comes back
// after a while.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { edt, UnauthorizedError, type Favori, type RoomEvent, type Timetable } from './edt';
import { timetableLoaded } from './edtChanges';
import { reloadChangeHistory } from './edtHistory';
import { loadWatchPref, NO_FAVORI, publishFavoris, resolveWatchKey, useWatchState } from './edtWatch';
import { isHoliday, isTravelTime } from './events';
import { getPref, setPref } from './prefs';
import { useOnRefresh } from './refresh';
import { useSession } from './sessionContext';
import { t } from './i18n';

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
  reload: () => void;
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
  const [cache, setCache] = useState<Record<number, RoomEvent[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  const fail = useCallback(
    async (e: unknown) => {
      if (token && e instanceof UnauthorizedError && !(await edt.isTokenValid(token))) {
        // Renews the token (effects re-run with it) or logs out; false = couldn't reach CAS.
        if (!(await expire())) setError(t('session.renewFailed'));
      } else setError(e instanceof Error ? e.message : String(e));
    },
    [token, expire],
  );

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
    if (!token) return;
    let cancelled = false;
    edt
      .getFavoris(token)
      .then((f) => !cancelled && setFavoris(f))
      .catch((e) => {
        if (!cancelled) fail(e);
      });
    return () => {
      cancelled = true;
    };
  }, [token, reloads, fail]);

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

  useEffect(() => {
    if (!token || key === null || cache[key]) return;
    let cancelled = false;
    fetchTimetable(token, key)
      .then((tt) => {
        if (cancelled) return;
        setCache((c) => ({ ...c, [key]: tt.events }));
        if (key === watchKeyRef.current) timetableLoaded(key, tt);
      })
      .catch((e) => {
        if (!cancelled) fail(e);
      });
    return () => {
      cancelled = true;
    };
  }, [token, key, cache, fail]);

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
    setPref(PREF_KEY, String(id));
  }, []);

  // Pull to refresh (home): replaces the data once it has arrived; other favoris are fetched again when picked.
  const refresh = async () => {
    if (!token || key === null) return;
    try {
      const [f, tt] = await Promise.all([edt.getFavoris(token), fetchTimetable(token, key), loadWatched()]);
      setFavoris(f);
      setCache({ [key]: tt.events });
      setError(null);
      if (key === watchKeyRef.current) timetableLoaded(key, tt);
    } catch (e) {
      await fail(e);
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

  const reload = useCallback(() => {
    setFavoris(null);
    setCache({});
    setError(null);
    setReloads((n) => n + 1);
  }, []);

  const raw = key === null ? null : (cache[key] ?? null);
  const { events, travel, holidays } = useMemo(
    () =>
      raw
        ? {
            events: raw.filter((e) => !isTravelTime(e) && !isHoliday(e)),
            travel: raw.filter(isTravelTime),
            holidays: raw.filter(isHoliday),
          }
        : { events: null, travel: null, holidays: null },
    [raw],
  );
  const value = useMemo(
    () => ({ favoris, selected, selectFavori, events, travel, holidays, error, loading: !events && !error, reload }),
    [favoris, selected, selectFavori, events, travel, holidays, error, reload],
  );
  return <PersonalDataContext.Provider value={value}>{children}</PersonalDataContext.Provider>;
}

export function usePersonalData(): PersonalData {
  const v = useContext(PersonalDataContext);
  if (!v) throw new Error('usePersonalData must be used inside <PersonalDataProvider>');
  return v;
}
