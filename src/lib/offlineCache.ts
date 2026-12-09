// Offline copy of the timetable data, for spotty networks on campus: the user's favoris, the last timetables
// loaded (the one shown and the watched one), the list of rooms and the events of the pinned rooms. Read at launch so the
// timetable, the home widgets and the now bar work before (or without) the network; replaced by every
// successful fetch. Stays on the device (Paths.document, readable after the first unlock), deleted at logout.
// Only pinned rooms are kept: every room's timetable would be far too much.
import { File, Paths } from 'expo-file-system';
import type { Campus, Favori, RoomEvent } from './edt-core';

/** Bump when a saved shape changes: older files are then ignored. */
const VERSION = 1;
/** Timetables kept (most recently saved first): the one shown, the watched one, the previous one. */
const MAX_TIMETABLES = 3;
/** Room events that ended before this long ago aren't kept (nobody looks back at a room's past). */
const ROOM_PAST_MS = 86_400_000;

export type Saved<T> = { savedAt: number; data: T };

export type OfflineTimetables = {
  favoris: Saved<Favori[]> | null;
  /** Key = favori id, or NO_FAVORI (edtWatch.ts) for the personal timetable. */
  timetables: Record<string, Saved<RoomEvent[]>>;
};
export type OfflineRooms = Record<string, Saved<RoomEvent[]>>;

type TimetableFile = OfflineTimetables & { version: number };
type RoomsFile = { version: number; rooms: OfflineRooms };

const timetableFile = () => new File(Paths.document, 'offline-timetable.json');
const roomsFile = () => new File(Paths.document, 'offline-rooms.json');
const roomListFile = () => new File(Paths.document, 'offline-room-list.json');
type RoomListFile = { version: number } & Saved<Campus[]>;

async function readJson<T extends { version: number }>(file: File, valid: (v: T) => boolean): Promise<T | null> {
  try {
    if (!file.exists) return null;
    const v = JSON.parse(await file.text()) as T;
    return v?.version === VERSION && valid(v) ? v : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Reads and writes go through one queue: each save reads the file, changes it and writes it back in turn.
let queue: Promise<unknown> = Promise.resolve();
function queued<T>(task: () => Promise<T>, fallback: T): Promise<T> {
  const run = queue.then(task).catch((e) => {
    if (__DEV__) console.warn('[offlineCache]', e);
    return fallback;
  });
  queue = run;
  return run;
}

const readTimetables = async (): Promise<TimetableFile> =>
  (await readJson<TimetableFile>(timetableFile(), (v) => isObject(v.timetables))) ?? {
    version: VERSION,
    favoris: null,
    timetables: {},
  };
const readRooms = async (): Promise<RoomsFile> =>
  (await readJson<RoomsFile>(roomsFile(), (v) => isObject(v.rooms))) ?? { version: VERSION, rooms: {} };

/** The saved favoris and timetables (empty when there are none). */
export function readOfflineTimetables(): Promise<OfflineTimetables> {
  return queued(
    async () => {
      const { favoris, timetables } = await readTimetables();
      return { favoris, timetables };
    },
    { favoris: null, timetables: {} },
  );
}

export function saveOfflineFavoris(favoris: Favori[], now = Date.now()) {
  return queued(async () => {
    const f = await readTimetables();
    f.favoris = { savedAt: now, data: favoris };
    await timetableFile().write(JSON.stringify(f));
  }, undefined);
}

export function saveOfflineTimetable(key: number, events: RoomEvent[], now = Date.now()) {
  return queued(async () => {
    const f = await readTimetables();
    const all: Record<string, Saved<RoomEvent[]>> = { ...f.timetables, [key]: { savedAt: now, data: events } };
    const entries = Object.entries(all)
      .sort(([, a], [, b]) => b.savedAt - a.savedAt)
      .slice(0, MAX_TIMETABLES);
    f.timetables = Object.fromEntries(entries);
    await timetableFile().write(JSON.stringify(f));
  }, undefined);
}

/** The saved events of a room, if it was pinned when last loaded. */
export function readOfflineRoom(code: string): Promise<Saved<RoomEvent[]> | null> {
  return queued(async () => (await readRooms()).rooms[code] ?? null, null);
}

/** Saves a pinned room's events (the past ones dropped) and forgets the rooms no longer in `keep`. */
export function saveOfflineRoom(code: string, events: RoomEvent[], keep: string[], now = Date.now()) {
  return queued(async () => {
    const f = await readRooms();
    const data = events.filter((e) => Date.parse(e.end) > now - ROOM_PAST_MS);
    const all: OfflineRooms = { ...f.rooms, [code]: { savedAt: now, data } };
    f.rooms = Object.fromEntries(Object.entries(all).filter(([c]) => keep.includes(c)));
    await roomsFile().write(JSON.stringify(f));
  }, undefined);
}

/** The list of rooms (Salles tab), as last downloaded. */
export function readOfflineRoomList(): Promise<Saved<Campus[]> | null> {
  return queued(async () => {
    const f = await readJson<RoomListFile>(roomListFile(), (v) => Array.isArray(v.data));
    return f && { savedAt: f.savedAt, data: f.data };
  }, null);
}

export function saveOfflineRoomList(campuses: Campus[], now = Date.now()) {
  return queued(async () => {
    const f: RoomListFile = { version: VERSION, savedAt: now, data: campuses };
    await roomListFile().write(JSON.stringify(f));
  }, undefined);
}

/** Logout: deletes every file. */
export function clearOfflineData() {
  return queued(async () => {
    for (const f of [timetableFile(), roomsFile(), roomListFile()]) if (f.exists) f.delete();
  }, undefined);
}
