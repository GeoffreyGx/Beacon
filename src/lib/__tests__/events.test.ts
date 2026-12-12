import type { RoomEvent } from '../edt-core';
import {
  clusterWidths,
  eventDay,
  isHoliday,
  isTravelTime,
  isWeekendEvent,
  normalizeSearch,
  parseTitle,
  placeEvents,
  titleField,
} from '../events';

const ev = (
  start: string,
  end: string,
  title = 'Matière : Maths\nEnseignant : Dupont\nTD : G1\nType : TD',
  type = 'TD',
): RoomEvent => ({
  start,
  end,
  title,
  type,
  code: null,
  memo: null,
  favori: '',
});

describe('parseTitle / titleField', () => {
  it('splits "Key : value" lines and keeps other lines as keys', () => {
    expect(parseTitle('Matière : Maths\n  \nAnnulé\nSalle : S2 : CERI\n')).toEqual([
      { key: 'Matière', value: 'Maths' },
      { key: 'Annulé', value: '' },
      { key: 'Salle', value: 'S2 : CERI' },
    ]);
  });

  it('titleField returns the first matching key', () => {
    expect(titleField('Promotions : L3\nTD : G2', 'TD', 'Promotions')).toBe('L3');
    expect(titleField('Matière : X', 'Salle')).toBeUndefined();
  });
});

test('normalizeSearch ignores case, accents and spaces', () => {
  expect(normalizeSearch('  Amphi  Ada Lovelace ')).toBe('amphiadalovelace');
  expect(normalizeSearch('Férié')).toBe('ferie');
  expect(normalizeSearch('Salle Été')).toBe(normalizeSearch('salleete'));
});

test('travel time and holiday markers', () => {
  expect(isTravelTime(ev('2026-11-30T09:00:00+01:00', '2026-11-30T09:30:00+01:00', 'Temps de déplacement'))).toBe(true);
  expect(isTravelTime(ev('2026-11-30T09:00:00+01:00', '2026-11-30T09:30:00+01:00'))).toBe(false);
  expect(isHoliday(ev('2026-11-11T00:00:00+01:00', '2026-11-12T00:00:00+01:00', 'Férié : Armistice'))).toBe(true);
  expect(isHoliday(ev('2026-11-11T08:00:00+01:00', '2026-11-11T10:00:00+01:00', 'Matière : Jours fériés'))).toBe(false);
});

test('eventDay is the Paris day the event starts on', () => {
  expect(eventDay(ev('2026-11-30T23:30:00Z', '2026-12-01T00:30:00Z'))).toBe('2026-12-01');
});

describe('placeEvents', () => {
  const day = '2026-11-30';

  it('converts to Paris minutes and builds labels from the title', () => {
    const { placed, lanes } = placeEvents([ev('2026-11-30T08:00:00+01:00', '2026-11-30T09:30:00+01:00')], day, 0, 1440);
    expect(lanes).toBe(1);
    expect(placed).toEqual([
      expect.objectContaining({ startMin: 8 * 60, endMin: 9 * 60 + 30, lane: 0, label: 'Maths', sublabel: 'G1 · Dupont' }),
    ]);
  });

  it('falls back to the first line, then the type, for the label', () => {
    const { placed } = placeEvents(
      [
        ev('2026-11-30T08:00:00+01:00', '2026-11-30T09:00:00+01:00', 'Réunion'),
        ev('2026-11-30T10:00:00+01:00', '2026-11-30T11:00:00+01:00', '', 'CM'),
      ],
      day,
      0,
      1440,
    );
    expect(placed.map((p) => p.label)).toEqual(['Réunion', 'CM']);
  });

  it('skips other days and events outside the window, and clips the rest', () => {
    const events = [
      ev('2026-11-29T10:00:00+01:00', '2026-11-29T11:00:00+01:00'), // day before
      ev('2026-11-30T06:00:00+01:00', '2026-11-30T07:30:00+01:00'), // before the window
      ev('2026-11-30T07:30:00+01:00', '2026-11-30T09:00:00+01:00'), // clipped at 08:00
      ev('2026-11-30T19:00:00+01:00', '2026-11-30T21:00:00+01:00'), // clipped at 20:00
    ];
    const { placed } = placeEvents(events, day, 8 * 60, 20 * 60);
    expect(placed.map((p) => [p.startMin, p.endMin])).toEqual([
      [8 * 60, 9 * 60],
      [19 * 60, 20 * 60],
    ]);
  });

  it('spreads an event over several days', () => {
    const e = ev('2026-11-29T22:00:00+01:00', '2026-12-01T02:00:00+01:00');
    expect(placeEvents([e], '2026-11-30', 0, 1440).placed[0]).toMatchObject({ startMin: 0, endMin: 1440 });
    expect(placeEvents([e], '2026-12-01', 0, 1440).placed[0]).toMatchObject({ startMin: 0, endMin: 120 });
  });

  it('puts overlapping events in separate lanes and reuses freed lanes', () => {
    const { placed, lanes } = placeEvents(
      [
        ev('2026-11-30T08:00:00+01:00', '2026-11-30T10:00:00+01:00'),
        ev('2026-11-30T09:00:00+01:00', '2026-11-30T11:00:00+01:00'),
        ev('2026-11-30T10:00:00+01:00', '2026-11-30T12:00:00+01:00'),
        ev('2026-11-30T14:00:00+01:00', '2026-11-30T15:00:00+01:00'),
      ],
      day,
      0,
      1440,
    );
    expect(lanes).toBe(2);
    expect(placed.map((p) => p.lane)).toEqual([0, 1, 0, 0]);
    expect(clusterWidths(placed)).toEqual([2, 2, 2, 1]);
  });

  it('reports one lane for an empty day', () => {
    expect(placeEvents([], day, 0, 1440)).toEqual({ placed: [], lanes: 1 });
    expect(clusterWidths([])).toEqual([]);
  });
});

describe('isWeekendEvent', () => {
  it('flags classes starting on a Saturday or Sunday (Paris time)', () => {
    expect(isWeekendEvent(ev('2026-11-28T09:00:00Z', '2026-11-28T10:00:00Z'))).toBe(true); // Saturday
    expect(isWeekendEvent(ev('2026-11-29T09:00:00Z', '2026-11-29T10:00:00Z'))).toBe(true); // Sunday
    expect(isWeekendEvent(ev('2026-11-30T09:00:00Z', '2026-11-30T10:00:00Z'))).toBe(false); // Monday
    // Sunday 23:30 UTC = Monday 00:30 in Paris.
    expect(isWeekendEvent(ev('2026-11-29T23:30:00Z', '2026-11-30T01:00:00Z'))).toBe(false);
  });
});
