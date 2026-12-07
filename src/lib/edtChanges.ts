// Foreground side of the change detection: every load of the watched timetable (PersonalDataProvider)
// is compared with the "notified" snapshot (edtWatch.ts); the differences go to the change history
// (edtHistory.ts), which the home alert and the "Changements" screen show. Works in every notification
// mode, "off" included: it only needs the foreground fetch. Each load also offers its export link
// (`hashUrl`) for the background check.
import type { Timetable } from './edt-core';
import { diffEvents } from './edtDiff';
import { addChanges } from './edtHistory';
import { offerWatchLink, readSnapshot, writeSnapshot } from './edtWatch';

/** The latest load being processed: an older one finishing later is ignored. */
let current: object | null = null;

/** Called when a load replaced the export link (edtBackground: the server subscription must follow). */
let linkListener: (() => void) | null = null;
export const setLinkListener = (fn: (() => void) | null) => {
  linkListener = fn;
};

/** Called with the watched timetable every time it is fetched in the foreground. */
export async function timetableLoaded(favoriKey: number, timetable: Timetable) {
  const load = (current = {});
  if (await offerWatchLink(favoriKey, timetable.hashUrl).catch(() => false)) linkListener?.();
  const before = await readSnapshot();
  if (current !== load) return; // a newer load arrived meanwhile
  // First load, or another timetable: nothing to compare with yet.
  const changes = before && before.favoriKey === favoriKey ? diffEvents(before.events, before.savedAt, timetable.events) : [];
  await writeSnapshot(favoriKey, timetable.events);
  await addChanges(changes);
}

/** Forget the load in progress (sign-out). */
export function resetTimetableChanges() {
  current = null;
}
