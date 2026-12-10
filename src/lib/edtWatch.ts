// The watched timetable: the one whose changes go to the history (edtHistory.ts), the home alert and the
// notifications. The user picks it in Réglages → Notifications (pref `edt_watch`); unset, it's the one
// shown in Mon EDT.
//
// Saved state, readable after the first unlock (so also by the background check on a locked iPhone):
// - the "notified" snapshot (Paths.document/edt-snapshot.json): the last version known, written by every
//   fetch, foreground (JSON API) or background (ICS export), so a change is reported once. Only the watched
//   window is kept, normalized (watchWindow), so both sources compare.
// - the export link (keychain `edt_watch_link`): the `hashUrl` of the watched timetable's ICS export (no token
//   needed, see edt-core.ts). The API hands out a new one on every request and the old ones keep working, so
//   the saved one is only replaced when needed (offerWatchLink), not on every load.
import { File, Paths } from 'expo-file-system';
import type { Favori, RoomEvent } from './edt-core';
import { watchWindow } from './edtDiff';
import { getLang } from './i18n';
import { getPref, removePref, setPref } from './prefs';
import { getItem, removeItem, setItem } from './storage';
import { createStore } from './store';

/** Bump when the saved shape changes: older files are then ignored. */
const VERSION = 2;

/** Timetable key used when the user has no favoris (events_perso). */
export const NO_FAVORI = -1;

export type Snapshot = {
  version: number;
  /** Favori id, or NO_FAVORI. */
  favoriKey: number;
  /** App language when saved, for background notifications (the prefs may be unreadable then). */
  lang: string;
  savedAt: number;
  events: RoomEvent[];
};

const snapshotFile = () => new File(Paths.document, 'edt-snapshot.json');
/** Written by older builds (the "seen" snapshot, replaced by the change history). */
const legacySeenFile = () => new File(Paths.document, 'edt-seen.json');

export async function readSnapshot(): Promise<Snapshot | null> {
  try {
    const f = snapshotFile();
    if (!f.exists) return null;
    const s = JSON.parse(await f.text()) as Snapshot;
    return s?.version === VERSION && Array.isArray(s.events) ? s : null;
  } catch {
    return null;
  }
}

/** Saves `events` (all of them: only the watched window is kept, normalized) and returns what was saved. */
export async function writeSnapshot(favoriKey: number, events: RoomEvent[], lang: string = getLang()): Promise<Snapshot> {
  const now = Date.now();
  const s: Snapshot = { version: VERSION, favoriKey, lang, savedAt: now, events: watchWindow(events, now) };
  try {
    await snapshotFile().write(JSON.stringify(s));
  } catch (e) {
    if (__DEV__) console.warn('[edtWatch] could not save the snapshot:', e);
  }
  return s;
}

export function deleteSnapshot() {
  for (const f of [snapshotFile(), legacySeenFile()]) {
    try {
      if (f.exists) f.delete();
    } catch {
      // already gone
    }
  }
}

// ---- Export link ----------------------------------------------------------------------

export type WatchLink = {
  /** Timetable the link is for (favori id or NO_FAVORI). */
  favoriKey: number;
  hashUrl: string;
  savedAt: number;
  /** End of the export's validity period (X-CALEND), once a check has read it. */
  validUntil: number | null;
  /** The export refused it: replace it at the next foreground load. */
  broken?: boolean;
};

const LINK_KEY = 'edt_watch_link';
const BG = { background: true };
/** A link older than this is replaced at the next load (a new semester may need a new one). */
const LINK_MAX_AGE_MS = 30 * 86_400_000;

export async function getWatchLink(): Promise<WatchLink | null> {
  try {
    const raw = await getItem(LINK_KEY, BG);
    const link = raw ? (JSON.parse(raw) as WatchLink) : null;
    return link && typeof link.hashUrl === 'string' && typeof link.favoriKey === 'number' ? link : null;
  } catch {
    return null;
  }
}

const saveLink = (link: WatchLink) => setItem(LINK_KEY, JSON.stringify(link), BG);

/** Whether the saved link must be replaced by a fresh one for `favoriKey`. */
export function linkNeedsReplacing(link: WatchLink | null, favoriKey: number, now = Date.now()): boolean {
  return (
    !link ||
    link.favoriKey !== favoriKey ||
    !!link.broken ||
    (link.validUntil !== null && now >= link.validUntil) ||
    now - link.savedAt > LINK_MAX_AGE_MS
  );
}

/**
 * A foreground load of the watched timetable came with `hashUrl`: saved if the current link must be
 * replaced. Resolves to true when it was (the server subscription must then be updated).
 */
export async function offerWatchLink(favoriKey: number, hashUrl: string | null): Promise<boolean> {
  if (!hashUrl) return false;
  if (!linkNeedsReplacing(await getWatchLink(), favoriKey)) return false;
  await saveLink({ favoriKey, hashUrl, savedAt: Date.now(), validUntil: null });
  return true;
}

/** After a check: the export's validity period, or "refused". */
export async function updateWatchLink(patch: Pick<WatchLink, 'hashUrl'> & Partial<Pick<WatchLink, 'validUntil' | 'broken'>>) {
  const link = await getWatchLink();
  if (!link || link.hashUrl !== patch.hashUrl) return; // replaced meanwhile
  await saveLink({ ...link, ...patch });
}

export const clearWatchLink = () => removeItem(LINK_KEY, BG);

// ---- Watched timetable ----------------------------------------------------------------

const WATCH_PREF = 'edt_watch';

/**
 * `pref`: the saved choice (favori id, or NO_FAVORI), null = follow Mon EDT, undefined = not read yet.
 * `favoris`: the user's timetables, published by PersonalDataProvider for Réglages (outside the tabs).
 */
const store = createStore<{ pref: number | null | undefined; favoris: Favori[] | null }>({ pref: undefined, favoris: null });
let loading: Promise<void> | null = null;

export function loadWatchPref(): Promise<void> {
  loading ??= getPref(WATCH_PREF)
    .then((v) => store.set({ pref: v && /^-?\d+$/.test(v) ? Number(v) : null }))
    .catch(() => store.set({ pref: null }));
  return loading;
}

export const useWatchState = () => store.useValue();

export async function setWatchedTimetable(favoriKey: number | null) {
  store.set({ pref: favoriKey });
  if (favoriKey === null) await removePref(WATCH_PREF);
  else await setPref(WATCH_PREF, String(favoriKey));
}

export const publishFavoris = (favoris: Favori[] | null) => {
  if (store.get().favoris !== favoris) store.set({ favoris });
};

/**
 * The timetable to watch: the saved choice if it still exists, else the one shown (`shownKey`). Null until
 * the favoris and the preference are known.
 */
export function resolveWatchKey(
  pref: number | null | undefined,
  favoris: Favori[] | null,
  shownKey: number | null,
): number | null {
  if (pref === undefined || favoris === null || shownKey === null) return null;
  const exists = pref === NO_FAVORI ? favoris.length === 0 : favoris.some((f) => f.id === pref);
  return pref !== null && exists ? pref : shownKey;
}

/** Sign-out: forget the choice too. */
export async function resetWatch() {
  store.set({ pref: null, favoris: null });
  loading = null;
  await removePref(WATCH_PREF);
}
