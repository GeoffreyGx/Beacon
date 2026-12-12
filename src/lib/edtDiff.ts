// Timetable change detection: compares two versions of the same timetable and lists what changed
// (classes added, removed or cancelled, moved to another time or room). Used by the foreground loads
// (src/lib/edtChanges.ts) and the background check (src/lib/edtBackground.ts); the results go to the change
// history (src/lib/edtHistory.ts). Pure logic, no storage.
//
// The two versions may come from different sources: the JSON API (foreground) and the ICS export
// (background, ics.ts). Both go through `normalizeForWatch` first: the ICS has no cancelled classes (they
// disappear), so they are dropped from the JSON too and a cancellation shows up as a removal; travel slots and
// holidays are dropped from both. The diff never sees the 'cancelled' kind from normalized data; it stays for older history entries.
import type { RoomEvent } from './edt-core';
import { eventDay, isHoliday, isTravelTime, isWeekendEvent, titleField } from './events';
import { formatMinutes, parisParts, shortDayLabel } from './time';
import { t, tn } from './i18n';

/** How far ahead changes are watched. */
export const WATCH_DAYS = 28;
const WINDOW_MS = WATCH_DAYS * 86_400_000;
/** A class reappearing further away than this is a removal plus an addition, not a move. */
const MAX_MOVE_MS = 7 * 86_400_000;

export type TimetableChange =
  | { kind: 'added'; event: RoomEvent }
  | { kind: 'cancelled'; event: RoomEvent }
  | { kind: 'removed'; event: RoomEvent }
  | { kind: 'moved'; before: RoomEvent; after: RoomEvent };

const ms = (iso: string) => new Date(iso).getTime();
const subject = (e: RoomEvent) => titleField(e.title, 'Matière') ?? e.title.split('\n')[0] ?? e.type;
const room = (e: RoomEvent) => titleField(e.title, 'Salle', 'Salles') ?? e.code ?? '';
/** Group the class is for (several TD groups of one subject can share a day). */
const group = (e: RoomEvent) => titleField(e.title, 'TD', 'Promotion', 'Promotions') ?? '';
const isCancelled = (e: RoomEvent) => e.type === 'Annulation' || /annul/i.test(e.title.split('\n')[0] ?? '');
const sameEvent = (a: RoomEvent, b: RoomEvent) =>
  ms(a.start) === ms(b.start) && ms(a.end) === ms(b.end) && a.title === b.title && a.type === b.type && a.code === b.code;

/**
 * The same event whatever its source (JSON API or ICS export): cancelled classes, travel slots,
 * public holidays and weekend classes (planning software mistakes: never shown nor notified) removed; `type` read from the title, `code` / `memo` / `favori` cleared (the ICS doesn't
 * have them). Only the start, end and title are compared.
 */
export function normalizeForWatch(events: RoomEvent[]): RoomEvent[] {
  return events
    .filter((e) => !isCancelled(e) && !isTravelTime(e) && !isHoliday(e) && !isWeekendEvent(e))
    .map((e) => ({ ...e, type: titleField(e.title, 'Type') ?? '', code: null, memo: null, favori: '' }));
}

/** The events worth watching, normalized: classes starting in [from, from + WATCH_DAYS). */
export function watchWindow(events: RoomEvent[], from = Date.now()): RoomEvent[] {
  return normalizeForWatch(events).filter((e) => {
    const s = ms(e.start);
    return s >= from && s < from + WINDOW_MS;
  });
}

/**
 * Changes from `before` (saved at `beforeAt`) to `after` (fetched now), both normalized first (either
 * source works). Only classes that haven't started yet and were inside both windows are compared, so the
 * window sliding forward isn't a change.
 */
export function diffEvents(before: RoomEvent[], beforeAt: number, after: RoomEvent[], now = Date.now()): TimetableChange[] {
  const end = Math.min(beforeAt, now) + WINDOW_MS;
  const inRange = (e: RoomEvent) => ms(e.start) >= now && ms(e.start) < end;
  let old = normalizeForWatch(before).filter(inRange);
  let next = normalizeForWatch(after).filter(inRange);

  // 1. Unchanged events.
  const unchanged = new Set<RoomEvent>();
  for (const n of next) {
    const o = old.find((o) => !unchanged.has(o) && sameEvent(o, n));
    if (o) {
      unchanged.add(o);
      unchanged.add(n);
    }
  }
  old = old.filter((e) => !unchanged.has(e));
  next = next.filter((e) => !unchanged.has(e));

  // 2. Same class (subject + group, less than a week apart) whose time, room or status changed:
  // closest start first, so a moved class pairs with its new slot rather than next week's.
  const changes: TimetableChange[] = [];
  const key = (e: RoomEvent) => `${subject(e)}|${group(e)}`;
  const pairs: [RoomEvent, RoomEvent, number][] = [];
  for (const o of old)
    for (const n of next) {
      const gap = Math.abs(ms(o.start) - ms(n.start));
      if (key(o) === key(n) && gap < MAX_MOVE_MS) pairs.push([o, n, gap]);
    }
  pairs.sort((a, b) => a[2] - b[2]);
  const paired = new Set<RoomEvent>();
  for (const [o, n] of pairs) {
    if (paired.has(o) || paired.has(n)) continue;
    paired.add(o);
    paired.add(n);
    if (isCancelled(n) && !isCancelled(o)) changes.push({ kind: 'cancelled', event: o });
    else if (isCancelled(o) && !isCancelled(n)) changes.push({ kind: 'added', event: n });
    else if (ms(o.start) !== ms(n.start) || ms(o.end) !== ms(n.end) || room(o) !== room(n))
      changes.push({ kind: 'moved', before: o, after: n });
    // Otherwise only details changed (teacher, memo…): not worth a notification.
  }

  // 3. Whatever is left disappeared or appeared.
  for (const o of old) if (!paired.has(o) && !isCancelled(o)) changes.push({ kind: 'removed', event: o });
  for (const n of next) {
    if (paired.has(n)) continue;
    changes.push(isCancelled(n) ? { kind: 'cancelled', event: n } : { kind: 'added', event: n });
  }

  return changes.sort((a, b) => ms(changeEvent(a).start) - ms(changeEvent(b).start));
}

/** The event a change is about (the new version for moves). */
export const changeEvent = (c: TimetableChange) => (c.kind === 'moved' ? c.after : c.event);

/** Paris day of a change, for grouping. */
export const changeDay = (c: TimetableChange) => eventDay(changeEvent(c));

const startLabel = (e: RoomEvent, withDay: boolean) => {
  const p = parisParts(new Date(e.start));
  return withDay ? `${shortDayLabel(p.day)} ${formatMinutes(p.minutes)}` : formatMinutes(p.minutes);
};

/** One line describing a change, without its day ("Réseaux : 10:00 · S3 → 11:00 · S5"). */
export function describeChange(c: TimetableChange): string {
  if (c.kind !== 'moved') {
    const e = c.event;
    return t(`edtChanges.${c.kind}`, { subject: subject(e), time: startLabel(e, false), room: room(e) || '—' });
  }
  const { before: o, after: n } = c;
  const timeChanged = ms(o.start) !== ms(n.start) || ms(o.end) !== ms(n.end);
  const otherDay = eventDay(o) !== eventDay(n);
  const side = (e: RoomEvent) =>
    [timeChanged ? startLabel(e, otherDay) : null, room(o) !== room(n) ? room(e) || '—' : null].filter(Boolean).join(' · ');
  return t('edtChanges.moved', { subject: subject(n), from: side(o), to: side(n) });
}

/** Same as describeChange, prefixed with the day ("Mar. 3 déc. · …"), for notifications. */
export const describeChangeWithDay = (c: TimetableChange) => `${shortDayLabel(changeDay(c))} · ${describeChange(c)}`;

/** Emoji in front of each line of a change notification (the history screen uses icons instead). */
export const CHANGE_EMOJI: Record<TimetableChange['kind'], string> = {
  added: '➕',
  cancelled: '❌',
  removed: '❌',
  moved: '🔁',
};

/** Lines in one notification: all of them up to this, else one less and a "+N more" line. */
export const NOTIFICATION_LINES = 5;

/**
 * Body of a change notification: "🔁 Mar. 3 déc. · Réseaux : 10:00 → 11:00", one line per change. The Beacon
 * server builds the same lines for instant pushes from the templates in edtPush.ts (`detailTexts`).
 */
export function notificationBody(changes: TimetableChange[]): string {
  const shown = changes.length <= NOTIFICATION_LINES ? changes : changes.slice(0, NOTIFICATION_LINES - 1);
  const lines = shown.map((c) => `${CHANGE_EMOJI[c.kind]} ${describeChangeWithDay(c)}`);
  if (shown.length < changes.length) lines.push(t('edtNotif.more', { count: changes.length - shown.length }));
  return lines.join('\n');
}

/** "2 cours déplacés, 1 annulé": counts per kind, for the alert title. */
export function summarizeChanges(changes: TimetableChange[]): string {
  const counts = { moved: 0, cancelled: 0, added: 0, removed: 0 };
  for (const c of changes) counts[c.kind]++;
  return (Object.keys(counts) as (keyof typeof counts)[])
    .filter((k) => counts[k] > 0)
    .map((k) => tn(`edtChanges.count.${k}`, counts[k]))
    .join(', ');
}
