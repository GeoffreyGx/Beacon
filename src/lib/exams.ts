// Upcoming exams ("Evaluation" events) of a timetable, for the home widget.
// A cancelled exam comes back with the type "Annulation", so it drops out on its own.
import type { RoomEvent } from './edt-core';
import { titleField } from './events';
import { parisParts } from './time';

export const isExam = (e: RoomEvent) => e.type === 'Evaluation';

export type Exam = {
  event: RoomEvent;
  /** Paris calendar day (YYYY-MM-DD) and minutes since Paris midnight. */
  day: string;
  start: number;
  end: number;
  subject: string;
  room?: string;
};

/**
 * Exams not over yet at `now`, the next one first. The same exam listed twice (one event per group or
 * per room) is kept once, with its rooms joined.
 */
export function upcomingExams(events: RoomEvent[], now: number = Date.now()): Exam[] {
  const byKey = new Map<string, Exam>();
  const sorted = events
    .filter((e) => isExam(e) && Date.parse(e.end) > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  for (const event of sorted) {
    const s = parisParts(new Date(event.start));
    const e = parisParts(new Date(event.end));
    const subject = titleField(event.title, 'Matière') ?? event.title.split('\n')[0] ?? event.type;
    const room = titleField(event.title, 'Salle', 'Salles');
    const key = `${Date.parse(event.start)}|${Date.parse(event.end)}|${subject}`;
    const same = byKey.get(key);
    if (same) {
      if (room && !same.room?.split(', ').includes(room)) same.room = same.room ? `${same.room}, ${room}` : room;
      continue;
    }
    byKey.set(key, { event, day: s.day, start: s.minutes, end: e.day === s.day ? e.minutes : 24 * 60, subject, room });
  }
  return [...byKey.values()];
}

/** Whole calendar days from `from` to `to` (YYYY-MM-DD keys). */
export function daysUntil(from: string, to: string): number {
  const utc = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}
