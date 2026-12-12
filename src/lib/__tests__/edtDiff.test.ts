import type { RoomEvent } from '../edt-core';
import {
  describeChange,
  diffEvents,
  normalizeForWatch,
  notificationBody,
  summarizeChanges,
  watchWindow,
  WATCH_DAYS,
} from '../edtDiff';
import { parseIcs, toIcs } from '../ics';
import { setLang } from '../../../tests/i18n';

const NOW = Date.UTC(2026, 11, 7, 7); // Monday 7 December 2026, 8:00 in Paris
const DAY = 86_400_000;
const HOUR = 3_600_000;

/** A class `days` after NOW at `hour` (UTC), one hour long. */
function event(days: number, hour: number, subject: string, room = 'S1', type = 'CM'): RoomEvent {
  const start = NOW - 7 * HOUR + days * DAY + hour * HOUR;
  return {
    start: new Date(start).toISOString(),
    end: new Date(start + HOUR).toISOString(),
    title: `Matière : ${subject}\nSalle : ${room}\nType : ${type}\n`,
    type,
    code: null,
    memo: null,
    favori: 'L1 Info',
  };
}
const travel = (days: number) => ({ ...event(days, 12, 'Temps de deplacement'), type: '' });
const holiday = (days: number) => ({ ...event(days, 0, ''), title: 'Férié\n', type: '' });

beforeAll(() => setLang('fr'));

describe('normalizeForWatch', () => {
  it('drops cancelled classes, travel slots and holidays, and keeps only what the ICS has', () => {
    const cancelled = event(1, 9, 'Réseaux', 'S2', 'Annulation');
    const out = normalizeForWatch([event(1, 8, 'Maths'), cancelled, travel(1), holiday(2)]);
    expect(out).toEqual([{ ...event(1, 8, 'Maths'), code: null, memo: null, favori: '', type: 'CM' }]);
  });

  it('drops weekend classes, so they are never notified (even from a snapshot saved before this rule)', () => {
    // NOW is a Monday: +5 = Saturday, +6 = Sunday.
    const week = [event(1, 8, 'Maths'), event(4, 8, 'Vendredi')];
    expect(normalizeForWatch([...week, event(5, 8, 'Samedi'), event(6, 8, 'Dimanche')])).toHaveLength(2);
    expect(diffEvents(week, NOW, [...week, event(5, 8, 'Samedi')], NOW)).toEqual([]);
    expect(diffEvents([...week, event(6, 8, 'Dimanche')], NOW, week, NOW)).toEqual([]);
  });

  it('makes the JSON API and the ICS export of one timetable identical', () => {
    // JSON: a cancelled class (kept with type "Annulation") and a class without a Type line.
    const json = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux', 'S2', 'Annulation'), { ...event(3, 9, 'Anglais'), type: '' }];
    // The export leaves the cancelled class out and reads the type from the title.
    const ics = parseIcs(toIcs({ name: 'L1', validFrom: 0, validUntil: NOW + 100 * DAY, events: json })).events;
    expect(diffEvents(json, NOW, ics, NOW)).toEqual([]);
    expect(diffEvents(ics, NOW, json, NOW)).toEqual([]);
  });
});

describe('watchWindow', () => {
  it(`keeps the next ${WATCH_DAYS} days, normalized`, () => {
    const events = [event(-1, 8, 'Hier'), event(0, 9, 'Aujourd’hui'), event(25, 9, 'Dans 25 jours'), event(29, 9, 'Trop loin')];
    expect(watchWindow(events, NOW).map((e) => e.title.split('\n')[0])).toEqual([
      'Matière : Aujourd’hui',
      'Matière : Dans 25 jours',
    ]);
  });
});

describe('diffEvents', () => {
  const before = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux', 'S2'), event(3, 10, 'Anglais')];

  it('finds moves, removals (cancellations included) and additions', () => {
    const after = [
      event(1, 10, 'Maths'), // two hours later
      event(2, 9, 'Réseaux', 'S2', 'Annulation'), // cancelled: gone once normalized
      event(3, 10, 'Anglais'),
      event(4, 14, 'Projet'),
    ];
    const changes = diffEvents(before, NOW, after, NOW);
    expect(changes.map((c) => c.kind)).toEqual(['moved', 'removed', 'added']);
    expect(changes.map(describeChange)).toEqual([
      'Maths : 09:00 → 11:00',
      'Annulé ou retiré : Réseaux, 10:00',
      'Nouveau : Projet, 15:00, S1',
    ]);
    expect(summarizeChanges(changes)).toBe('1 cours déplacé, 1 ajouté, 1 annulé ou retiré');
  });

  it('reports a room change as a move', () => {
    const changes = diffEvents(before, NOW, [event(1, 8, 'Maths', 'S9'), ...before.slice(1)], NOW);
    expect(changes.map(describeChange)).toEqual(['Maths : S1 → S9']);
  });

  it('ignores changes beyond the window and classes already started', () => {
    const far = [...before, event(WATCH_DAYS + 2, 9, 'Lointain')];
    expect(diffEvents(before, NOW, far, NOW)).toEqual([]);
    const later = NOW + 26 * HOUR; // Maths (day 1, 8:00 UTC) has started
    expect(diffEvents(before, NOW, before.slice(1), later)).toEqual([]);
  });

  it('does not report the window moving forward', () => {
    // Saved a week ago: classes beyond its window (day 21 to 28 from now) weren't in it.
    const savedAt = NOW - 7 * DAY;
    expect(diffEvents(before, savedAt, [...before, event(25, 9, 'Nouveau au bout')], NOW)).toEqual([]);
  });
});

describe('notificationBody', () => {
  it('one line per change with an emoji and the day', () => {
    const before = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux', 'S2')];
    const after = [event(1, 10, 'Maths'), event(3, 14, 'Projet')];
    expect(notificationBody(diffEvents(before, NOW, after, NOW))).toBe(
      [
        '🔁 Mar. 8 déc. · Maths : 09:00 → 11:00',
        '❌ Mer. 9 déc. · Annulé ou retiré : Réseaux, 10:00',
        '➕ Jeu. 10 déc. · Nouveau : Projet, 15:00, S1',
      ].join('\n'),
    );
  });

  it('5 lines at most: 4 and a count beyond', () => {
    // Weekdays only (weekend classes are never notified): Tue 8 → Fri 11, then Mon 14…
    const days = [1, 2, 3, 4, 7, 8, 9];
    const added = (n: number) => days.slice(0, n).map((d, i) => event(d, 8, `Cours ${i + 1}`));
    expect(notificationBody(diffEvents([], NOW, added(5), NOW)).split('\n')).toHaveLength(5);
    const lines = notificationBody(diffEvents([], NOW, added(7), NOW)).split('\n');
    expect(lines).toHaveLength(5);
    expect(lines[3]).toBe('➕ Ven. 11 déc. · Nouveau : Cours 4, 09:00, S1');
    expect(lines[4]).toBe('+3 autres changements');
  });
});
