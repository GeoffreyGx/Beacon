// History of the timetable changes detected for the watched timetable (edtWatch.ts), shown by the
// "Changements d'emploi du temps" screen (src/app/changes.tsx): latest first, with a "Clear all" button.
// The home alert (TimetableChangesBanner) and the dot on Mon EDT's button show while some entries are
// unread, i.e. newer than the last time that screen was opened.
//
// Written by the foreground loads (edtChanges.ts) and by the background check (edtBackground.ts), which may
// run while the app is suspended: the file is read again when the app comes back (reloadChangeHistory).
// Stored in Paths.document/edt-changes.json (readable after the first unlock, like the snapshot).
import { useEffect } from 'react';
import { File, Paths } from 'expo-file-system';
import type { TimetableChange } from './edtDiff';
import { createStore } from './store';

/** Bump when the saved shape changes: older files are then ignored. */
const VERSION = 1;
const MAX_ENTRIES = 50;
const MAX_AGE_MS = 90 * 86_400_000;

export type HistoryEntry = {
  id: string;
  /** When the changes were detected (epoch ms). */
  at: number;
  changes: TimetableChange[];
};

type Saved = { version: number; viewedAt: number; entries: HistoryEntry[] };

const file = () => new File(Paths.document, 'edt-changes.json');
const empty = (): Saved => ({ version: VERSION, viewedAt: 0, entries: [] });

const store = createStore<{ loaded: boolean; viewedAt: number; entries: HistoryEntry[] }>({
  loaded: false,
  viewedAt: 0,
  entries: [],
});

async function read(): Promise<Saved> {
  try {
    const f = file();
    if (!f.exists) return empty();
    const s = JSON.parse(await f.text()) as Saved;
    return s?.version === VERSION && Array.isArray(s.entries) ? s : empty();
  } catch {
    return empty();
  }
}

async function save(s: Saved) {
  store.set({ loaded: true, viewedAt: s.viewedAt, entries: s.entries });
  try {
    await file().write(JSON.stringify(s));
  } catch (e) {
    if (__DEV__) console.warn('[edtHistory] could not save:', e);
  }
}

const prune = (entries: HistoryEntry[], now: number) => entries.filter((e) => now - e.at < MAX_AGE_MS).slice(0, MAX_ENTRIES);

/** Reads the file again (app back in the foreground: the background check may have added entries). */
export async function reloadChangeHistory() {
  const s = await read();
  store.set({ loaded: true, viewedAt: s.viewedAt, entries: prune(s.entries, Date.now()) });
}

let loading: Promise<void> | null = null;
const ensureLoaded = () => (loading ??= reloadChangeHistory());

/** Records newly detected changes (nothing when the list is empty). */
export async function addChanges(changes: TimetableChange[], now = Date.now()) {
  if (!changes.length) return;
  const s = await read();
  const entry: HistoryEntry = { id: `${now}-${Math.random().toString(36).slice(2, 8)}`, at: now, changes };
  await save({ ...s, entries: prune([entry, ...s.entries], now) });
}

/** The history screen was opened: everything is read. */
export async function markChangesViewed(now = Date.now()) {
  const s = await read();
  if (!s.entries.some((e) => e.at > s.viewedAt)) return;
  await save({ ...s, viewedAt: now });
}

/** "Clear all". */
export async function clearChangeHistory(now = Date.now()) {
  await save({ version: VERSION, viewedAt: now, entries: [] });
}

/** Sign-out: delete the file. */
export function deleteChangeHistory() {
  loading = null;
  store.set({ loaded: false, viewedAt: 0, entries: [] });
  try {
    const f = file();
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

export function useChangeHistory() {
  useEffect(() => {
    ensureLoaded();
  }, []);
  const s = store.useValue();
  return { ...s, unread: s.entries.some((e) => e.at > s.viewedAt) };
}
