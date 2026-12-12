// Links from the home widgets to the tabs: "Mon EDT" on a given day (scrolled to a class) and "Salles" on a
// pinned room's campus. Tabs stay mounted, so each link carries a fresh `open` value: the screen applies a link
// once, even when the same one is opened twice (the user may have moved away in between).
import type { Campus } from './edt';

type Params = Record<string, string | string[] | undefined>;

let counter = 0;
const nonce = () => `${Date.now().toString(36)}-${++counter}`;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** "Mon EDT" on `day` (`YYYY-MM-DD`, Paris), scrolled to `minutes` (since midnight) when given. */
export function timetableLink(day: string, minutes?: number) {
  return {
    pathname: '/perso' as const,
    params: { day, ...(minutes !== undefined ? { at: String(minutes) } : {}), open: nonce() },
  };
}

export type TimetableLink = { open: string; day: string; minutes?: number };

/** The link in Mon EDT's params, or null (none, or a malformed day). */
export function parseTimetableLink(params: Params): TimetableLink | null {
  const open = one(params.open);
  const day = one(params.day);
  if (!open || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = Number(one(params.at));
  const minutes = one(params.at) !== undefined && Number.isInteger(at) && at >= 0 && at < 24 * 60 ? at : undefined;
  return { open, day, minutes };
}

/** "Salles" on the campus of the room `code`. */
export function roomLink(code: string) {
  return { pathname: '/salles' as const, params: { room: code, open: nonce() } };
}

export type RoomLink = { open: string; room: string };

export function parseRoomLink(params: Params): RoomLink | null {
  const open = one(params.open);
  const room = one(params.room);
  return open && room ? { open, room } : null;
}

/** The campus listing the room `code`, if any. */
export function campusOfRoom(campuses: Campus[], code: string): string | undefined {
  return campuses.find((c) => c.names.some((r) => r.code === code))?.letter;
}
