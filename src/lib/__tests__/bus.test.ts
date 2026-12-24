import { File, Paths } from 'expo-file-system';
import { strToU8, zipSync } from 'fflate';
import { freshModule, mockFetch } from '../../../tests/helpers';
import {
  busStops,
  campusChangeStop,
  compareLines,
  distanceM,
  formatHeadsign,
  isKeptLine,
  loadTimetable,
  realtimeMismatch,
  nearestStop,
  nearestStopServing,
  nextDepartures,
  parseFeed,
  parseGtfs,
  readFeed,
  samePlace,
  stopDepartures,
  type Timetable,
} from '../bus';
import type { RealtimeFeed } from '../gtfsRt';
import { parisEpoch } from '../time';

const csv = (rows: string[][]) => rows.map((r) => r.join(',')).join('\r\n');

/** A small ORIZO-like feed: C3 St Lazare → Grand Avignon, 04 Agrosciences, a school line, a DIRECT trip… */
function feedZip(extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    'routes.txt': csv([
      ['route_id', 'route_short_name', 'route_color', 'route_text_color'],
      ['R_C3', 'C3', 'E30613', 'FFFFFF'],
      ['R_04', '04', '', ''],
      ['R_A4', 'A4', '000000', 'FFFFFF'], // school service: dropped
    ]),
    'stops.txt':
      '﻿' + // BOM, as in the real file
      csv([
        ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
        ['SL1', 'St Lazare', '43.9500', '4.8100'],
        ['SL2', 'St Lazare', '43.9502', '4.8102'],
        ['UNI', 'Université', '43.9510', '4.8110'],
        ['GA', 'Grand Avignon', '43.9100', '4.8800'],
        ['AG', 'Agrosciences', '43.9150', '4.8900'],
        ['PO', '"Porte de l\'Oulle, centre"', '43.9520', '4.8000'],
      ]),
    'trips.txt': csv([
      ['route_id', 'service_id', 'trip_id', 'trip_headsign'],
      ['R_C3', 'WEEK', 'c3-morning', 'GRAND AVIGNON'],
      ['R_C3', 'WEEK', 'c3-direct', 'DIRECT P+R AGROPARC'],
      ['R_C3', 'WEEK', 'c3-back', 'SAINT-LAZARE'],
      ['R_C3', 'NIGHT', 'c3-night', ''],
      ['R_04', 'WEEK', '04-a', "PORTE DE L'OULLE"],
      ['R_A4', 'WEEK', 'a4', 'LYCEE'],
    ]),
    'stop_times.txt': csv([
      ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
      // listed out of order: stop_sequence decides
      ['c3-morning', '08:20:00', '08:20:00', 'GA', '3'],
      ['c3-morning', '08:00:00', '08:00:00', 'SL1', '1'],
      ['c3-morning', '08:05:00', '08:06:00', 'UNI', '2'],
      ['c3-direct', '09:00:00', '09:00:00', 'SL1', '1'],
      ['c3-direct', '09:12:00', '09:12:00', 'GA', '2'],
      ['c3-back', '17:00:00', '17:00:00', 'GA', '1'],
      ['c3-back', '17:20:00', '17:20:00', 'SL2', '2'],
      ['c3-back', '17:22:00', '17:22:00', 'UNI', '3'],
      ['c3-night', '24:30:00', '24:30:00', 'SL1', '1'], // after midnight, on the previous service day
      ['c3-night', '24:50:00', '24:50:00', 'GA', '2'],
      ['04-a', '10:00:00', '10:00:00', 'AG', '1'],
      ['04-a', '10:15:00', '10:15:00', 'PO', '2'],
      ['a4', '07:00:00', '07:00:00', 'SL1', '1'],
      ['a4', '07:30:00', '07:30:00', 'GA', '2'],
    ]),
    'calendar.txt': csv([
      ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
      ['WEEK', '1', '1', '1', '1', '1', '0', '0', '20261101', '20261231'],
      ['NIGHT', '1', '1', '1', '1', '1', '1', '1', '20261101', '20261231'],
    ]),
    'calendar_dates.txt': csv([
      ['service_id', 'date', 'exception_type'],
      ['WEEK', '20261201', '2'], // no service on Tuesday 1 December
      ['WEEK', '20261205', '1'], // extra service on Saturday 5 December
    ]),
    ...extra,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}

const at = (day: string, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return parisEpoch(day, h * 60 + m);
};
const hhmm = (ms: number) =>
  new Date(ms).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

let tt: Timetable;
beforeAll(() => {
  tt = parseGtfs(feedZip());
});

describe('lines and stops', () => {
  it('keeps the tram, numbered and C lines only', () => {
    expect(['T1', '04', '22', 'C3', 'c2'].every(isKeptLine)).toBe(true);
    expect(['A4', 'V4', 'S1', '907', '123', ''].some(isKeptLine)).toBe(false);
  });

  it('sorts tram, then C lines, then numbers', () => {
    expect(['22', '04', 'C3', 'T1', 'C10', 'C2', '5'].sort(compareLines)).toEqual(['T1', 'C2', 'C3', 'C10', '04', '5', '22']);
  });

  it('treats St Lazare and Université as one place', () => {
    expect(samePlace('St Lazare', 'Université')).toBe(true);
    expect(samePlace('Montaigne', 'Montaigne')).toBe(true);
    expect(samePlace('St Lazare', 'Grand Avignon')).toBe(false);
    expect(campusChangeStop('Agrosciences')).toBe('Grand Avignon');
    expect(campusChangeStop('Montaigne')).toBe('Montaigne');
  });

  it('formats headsigns', () => {
    expect(formatHeadsign("PORTE DE L'OULLE")).toBe("Porte de l'Oulle");
    expect(formatHeadsign('DIRECT P+R AGROPARC')).toBe('P+R Agroparc');
    expect(formatHeadsign('SAINT-LAZARE')).toBe('Saint-Lazare');
    expect(formatHeadsign('GARE TGV  LES ANGLES')).toBe('Gare TGV les Angles');
    expect(formatHeadsign("L'ISLE SUR LA SORGUE")).toBe("L'Isle sur la Sorgue");
    expect(formatHeadsign('IUT')).toBe('IUT');
  });

  it('distanceM / nearestStop', () => {
    expect(distanceM([43.95, 4.81], [43.95, 4.81])).toBe(0);
    expect(distanceM([43.95, 4.81], [43.96, 4.81])).toBeCloseTo(1112, -1); // 0.01° of latitude ≈ 1.1 km
    expect(nearestStop(tt, ['Grand Avignon', 'St Lazare', 'Nowhere'], [43.951, 4.811])?.name).toBe('St Lazare');
    expect(nearestStop(tt, ['Nowhere'], [43.95, 4.81])).toBeNull();
  });

  it('nearestStopServing: the nearest stop with a bus to one of the targets, the first targets preferred', () => {
    const oulle: [number, number] = [43.952, 4.8]; // Porte de l'Oulle: its only bus (04) doesn't go to Agroparc
    expect(nearestStopServing(tt, oulle, ['Grand Avignon'])).toEqual({
      from: 'St Lazare',
      to: 'Grand Avignon',
      distance: expect.any(Number),
    });
    // Too far to walk.
    expect(nearestStopServing(tt, oulle, ['Grand Avignon'], 500)).toBeNull();
    // From Agrosciences (04 only) to Centre-ville: Grand Avignon (C3), and its first target on the way.
    expect(nearestStopServing(tt, [43.915, 4.89], ['St Lazare', 'Université'])).toMatchObject({
      from: 'Grand Avignon',
      to: 'St Lazare',
    });
    expect(nearestStopServing(tt, [43.915, 4.89], ['Université', 'St Lazare'])?.to).toBe('Université');
    // The targets (and the same place) aren't candidates: from St Lazare, the nearest one to Université is Grand Avignon.
    expect(nearestStopServing(tt, [43.95, 4.81], ['Université'])?.from).toBe('Grand Avignon');
    expect(nearestStopServing(tt, [43.95, 4.81], ['Nowhere'])).toBeNull();
  });
});

describe('parseGtfs', () => {
  it('keeps the regular lines with their colours', () => {
    expect(tt.lineColors).toEqual({ C3: { bg: '#E30613', text: '#FFFFFF' }, '04': { bg: '#2563eb', text: '#ffffff' } });
    expect(tt.trips.map((t) => t.id).sort()).toEqual(['04-a', 'c3-back', 'c3-direct', 'c3-morning', 'c3-night']);
  });

  it('orders stop times by sequence and reads times past midnight', () => {
    const morning = tt.trips.find((t) => t.id === 'c3-morning')!;
    expect(morning.stops).toEqual([
      ['SL1', 8 * 3600],
      ['UNI', 8 * 3600 + 6 * 60],
      ['GA', 8 * 3600 + 20 * 60],
    ]);
    expect(tt.trips.find((t) => t.id === 'c3-night')!.stops[0][1]).toBe(24 * 3600 + 30 * 60);
  });

  it('reads headsigns, DIRECT trips and terminus fallback', () => {
    const byId = Object.fromEntries(tt.trips.map((t) => [t.id, t]));
    expect(byId['c3-direct']).toMatchObject({ limited: true, headsign: 'P+R Agroparc' });
    expect(byId['c3-morning']).toMatchObject({ limited: false, headsign: 'Grand Avignon' });
    expect(byId['c3-night'].headsign).toBe('Grand Avignon'); // no headsign: the terminus
  });

  it('reads quoted CSV fields and averages platform coordinates', () => {
    expect(tt.stopNames.PO).toBe("Porte de l'Oulle, centre");
    expect(tt.stopCoords['St Lazare'][0]).toBeCloseTo(43.9501, 4);
  });

  it('reads the calendar and its exceptions', () => {
    expect(tt.calendar.WEEK).toEqual({
      days: [true, true, true, true, true, false, false],
      start: '2026-11-01',
      end: '2026-12-31',
    });
    expect(tt.removed.WEEK).toEqual(['2026-12-01']);
    expect(tt.added.WEEK).toEqual(['2026-12-05']);
  });

  it('fails on a feed without any kept trip', () => {
    expect(() => parseGtfs(feedZip({ 'routes.txt': 'route_id,route_short_name\nR_A4,A4' }))).toThrow();
  });

  it('busStops lists each stop with its lines', () => {
    expect(busStops(tt)).toEqual([
      { name: 'Agrosciences', lines: ['04'] },
      { name: 'Grand Avignon', lines: ['C3'] },
      { name: "Porte de l'Oulle, centre", lines: ['04'] },
      { name: 'St Lazare', lines: ['C3'] },
      { name: 'Université', lines: ['C3'] },
    ]);
  });
});

describe('nextDepartures', () => {
  const MON = '2026-11-30';

  it('lists the next trips from one stop to another, soonest first', () => {
    // Within 24 h: Tuesday 1 December has no WEEK service (removed date), so nothing after the night bus.
    const deps = nextDepartures(tt, null, 'St Lazare', 'Grand Avignon', at(MON, '07:50'), 10);
    expect(deps.map((d) => [d.tripId, hhmm(d.expected), hhmm(d.arrival)])).toEqual([
      ['c3-morning', '08:00', '08:20'],
      ['c3-direct', '09:00', '09:12'],
      ['c3-night', '00:30', '00:50'], // Monday's night service, after midnight
    ]);
    expect(deps[1]).toMatchObject({ line: 'C3', limited: true, headsign: 'P+R Agroparc', realtime: false, canceled: false });
  });

  it('only counts trips going the right way', () => {
    expect(nextDepartures(tt, null, 'Grand Avignon', 'St Lazare', at(MON, '07:00')).map((d) => d.tripId)).toEqual(['c3-back']);
    expect(nextDepartures(tt, null, 'St Lazare', 'Université', at(MON, '07:00'))).toEqual([]); // same place
  });

  it('follows the calendar: weekdays, removed and added dates', () => {
    const ids = (day: string) =>
      nextDepartures(tt, null, 'St Lazare', 'Grand Avignon', at(day, '05:00'), 10).filter((d) => hhmm(d.expected) === '08:00');
    expect(ids('2026-11-30')).toHaveLength(1); // Monday
    expect(ids('2026-11-28')).toHaveLength(0); // Saturday
    expect(ids('2026-12-01')).toHaveLength(0); // removed
    expect(ids('2026-12-05')).toHaveLength(1); // added (Saturday)
  });

  it('handles the DST change (GTFS times count from noon minus 12 h)', () => {
    // 29 March 2027 is the Monday after the switch to summer time.
    const tt2 = parseGtfs(
      feedZip({
        'calendar.txt':
          'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nWEEK,1,1,1,1,1,1,1,20270301,20270430',
      }),
    );
    const dep = nextDepartures(tt2, null, 'St Lazare', 'Grand Avignon', at('2027-03-28', '07:00'))[0];
    expect(hhmm(dep.scheduled)).toBe('08:00');
  });

  it('applies realtime delays, cancellations and skipped stops', () => {
    const now = at(MON, '07:50');
    const rt: RealtimeFeed = {
      timestamp: now,
      trips: new Map([
        [
          'c3-morning',
          {
            canceled: false,
            stops: new Map([
              ['SL1', at(MON, '08:04')],
              ['GA', at(MON, '08:27')],
            ]),
          },
        ],
        ['c3-direct', { canceled: true, stops: new Map() }],
        ['c3-night', { canceled: false, stops: new Map([['SL1', null]]) }],
      ]),
    };
    const [morning, direct, night] = nextDepartures(tt, rt, 'St Lazare', 'Grand Avignon', now, 3);
    expect(morning).toMatchObject({ tripId: 'c3-morning', realtime: true, canceled: false });
    expect([hhmm(morning.scheduled), hhmm(morning.expected), hhmm(morning.arrival)]).toEqual(['08:00', '08:04', '08:27']);
    expect(direct).toMatchObject({ tripId: 'c3-direct', canceled: true });
    expect(night).toMatchObject({ tripId: 'c3-night', canceled: true }); // stop skipped
  });

  it('ignores realtime times far from the schedule (same trip, another day)', () => {
    const now = at(MON, '07:50');
    const rt: RealtimeFeed = {
      timestamp: now,
      trips: new Map([['c3-morning', { canceled: false, stops: new Map([['SL1', at('2026-11-27', '08:04')]]) }]]),
    };
    const [dep] = nextDepartures(tt, rt, 'St Lazare', 'Grand Avignon', now);
    expect(dep).toMatchObject({ realtime: false });
    expect(dep.expected).toBe(dep.scheduled);
  });

  it('applies a cancellation to that day’s bus, not to the next day’s', () => {
    const [WED, THU] = ['2026-12-02', '2026-12-03'];
    const canceled = { canceled: true, stops: new Map() };
    const rt: RealtimeFeed = { timestamp: at(WED, '07:50'), trips: new Map([['c3-morning', canceled]]) };
    const morning = (day: string) =>
      nextDepartures(tt, rt, 'St Lazare', 'Grand Avignon', at(day, '07:50'), 10).find((d) => d.tripId === 'c3-morning');
    expect(morning(WED)).toMatchObject({ canceled: true });
    expect(morning(THU)).toMatchObject({ canceled: false });
  });

  it('drops buses that have left, keeps a delayed one', () => {
    expect(nextDepartures(tt, null, 'St Lazare', 'Grand Avignon', at(MON, '08:01'))[0].tripId).toBe('c3-direct');
    const rt: RealtimeFeed = {
      timestamp: 0,
      trips: new Map([['c3-morning', { canceled: false, stops: new Map([['SL1', at(MON, '08:05')]]) }]]),
    };
    expect(nextDepartures(tt, rt, 'St Lazare', 'Grand Avignon', at(MON, '08:01'))[0].tripId).toBe('c3-morning');
  });
});

test('stopDepartures lists every departure from a stop, not arrivals at the end of a trip', () => {
  const MON = '2026-11-30';
  // c3-back ends St Lazare → Université (same place): an arrival, not a departure.
  expect(stopDepartures(tt, null, 'St Lazare', at(MON, '07:00'), 10).map((d) => d.tripId)).toEqual([
    'c3-morning',
    'c3-direct',
    'c3-night',
  ]);
  const [d] = stopDepartures(tt, null, 'Agrosciences', at(MON, '07:00'));
  expect(d).toMatchObject({ tripId: '04-a', line: '04', headsign: "Porte de l'Oulle" });
  expect(hhmm(d.arrival)).toBe('10:15'); // terminus
});

describe('pickup and drop-off rules', () => {
  const MON = '2026-11-30';
  // 04-a lets riders off only at Grand Avignon and on only at St Lazare (like a coach crossing a town it doesn't
  // serve); c3-morning has the usual rules at its ends only.
  const ruled = parseGtfs(
    feedZip({
      'stop_times.txt': csv([
        ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence', 'pickup_type', 'drop_off_type'],
        ['c3-morning', '08:00:00', '08:00:00', 'SL1', '1', '0', '1'],
        ['c3-morning', '08:05:00', '08:06:00', 'UNI', '2', '0', '0'],
        ['c3-morning', '08:20:00', '08:20:00', 'GA', '3', '1', '0'],
        ['04-a', '10:00:00', '10:00:00', 'AG', '1', '0', '1'],
        ['04-a', '10:05:00', '10:05:00', 'GA', '2', '1', '0'],
        ['04-a', '10:10:00', '10:10:00', 'SL1', '3', '0', '1'],
        ['04-a', '10:15:00', '10:15:00', 'PO', '4', '1', '2'], // 2: on request, allowed
      ]),
    }),
  );
  const ids = (from: string, to: string) => nextDepartures(ruled, null, from, to, at(MON, '07:00')).map((d) => d.tripId);

  it('keeps the stops where riders can’t get on / off, except at the ends', () => {
    const byId = Object.fromEntries(ruled.trips.map((t) => [t.id, t]));
    expect(byId['04-a']).toMatchObject({ noPickup: [1], noDropOff: [2] });
    expect(byId['c3-morning'].noPickup).toBeUndefined();
    expect(byId['c3-morning'].noDropOff).toBeUndefined();
  });

  it('only lists trips riders can take from one stop to the other', () => {
    expect(ids('Agrosciences', 'Grand Avignon')).toEqual(['04-a']);
    expect(ids('Agrosciences', 'St Lazare')).toEqual([]); // no getting off
    expect(ids('Grand Avignon', "Porte de l'Oulle, centre")).toEqual([]); // no getting on
    expect(ids('St Lazare', "Porte de l'Oulle, centre")).toEqual(['04-a']);
    expect(stopDepartures(ruled, null, 'Grand Avignon', at(MON, '07:00')).map((d) => d.tripId)).not.toContain('04-a');
  });
});

describe('realtimeMismatch', () => {
  const feed = (ids: string[]) => ({
    timestamp: 0,
    trips: new Map(ids.map((id) => [id, { canceled: false, stops: new Map() }])),
  });
  const many = (prefix: string) => Array.from({ length: 30 }, (_, i) => `${prefix}${i}`);

  it('flags a sizeable feed whose trips are all unknown (new timetable published)', () => {
    expect(realtimeMismatch(tt, feed(many('renewed-')))).toBe(true);
  });
  it('accepts a feed with at least one known trip, a small feed or no feed', () => {
    expect(realtimeMismatch(tt, feed([...many('other-'), tt.trips[0].id]))).toBe(false);
    expect(realtimeMismatch(tt, feed(['renewed-1']))).toBe(false);
    expect(realtimeMismatch(tt, null)).toBe(false);
  });
});

describe('loadTimetable', () => {
  const cache = () => new File(Paths.document, 'bus-timetable.json');

  it('downloads and caches the feed, then serves it from the cache', async () => {
    const fetch = mockFetch(() => new Response(feedZip()));
    const first = await loadTimetable();
    expect(first.trips).toHaveLength(5);
    expect(cache().exists).toBe(true);
    await loadTimetable();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('loadTimetable (fresh module)', () => {
  // The module keeps the timetable in memory: load a fresh copy for each scenario.
  const fresh = () => freshModule(() => require('../bus') as typeof import('../bus'));
  const writeCache = async (fetchedAt: number, version = 7) =>
    new File(Paths.document, 'bus-timetable.json').write(JSON.stringify({ ...parseGtfs(feedZip()), fetchedAt, version }));

  it('keeps using a stale cache when the download fails, and waits before retrying', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-30T08:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    await writeCache(Date.now() - 5 * 24 * 3600_000); // older than 3 days
    const { loadTimetable: load } = fresh();
    const fetch = mockFetch(() => new Response('', { status: 502 }));
    await expect(load()).resolves.toMatchObject({ version: 7 });
    await load();
    expect(fetch).toHaveBeenCalledTimes(1); // not retried right away
    jest.setSystemTime(Date.now() + 11 * 60_000);
    await load();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('re-downloads a cache from an older version', async () => {
    await writeCache(Date.now(), 5);
    const { loadTimetable: load } = fresh();
    const fetch = mockFetch(() => new Response(feedZip()));
    await load();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('re-downloads an outdated cache (realtime mismatch) unless it is less than 6 h old', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-08T08:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    await writeCache(Date.now() - 2 * 3600_000);
    const { loadTimetable: load } = fresh();
    const fetch = mockFetch(() => new Response(feedZip()));
    await load({ outdated: true });
    expect(fetch).not.toHaveBeenCalled(); // 2 h old: the realtime feed may just lag behind
    jest.setSystemTime(Date.now() + 5 * 3600_000);
    await load();
    expect(fetch).not.toHaveBeenCalled(); // not stale without the hint
    await load({ outdated: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('throws without a cache when the download fails', async () => {
    const { loadTimetable: load } = fresh();
    mockFetch(() => new Response('', { status: 500 }));
    await expect(load()).rejects.toThrow('500');
  });
});

test('readFeed: the same timetable as parseFeed, read in several slices, without blocking', async () => {
  // ≈1 MB of stop times (several slices), with accents, quotes and CRLF.
  const trips = Array.from({ length: 4000 }, (_, i) => `trip-é${i}`);
  const file = (rows: string[]) => strToU8(rows.join('\r\n'));
  const zip = zipSync({
    'routes.txt': file(['route_id,route_short_name', 'R,C3']),
    'stops.txt': file(['stop_id,stop_name,stop_lat,stop_lon', 'A,"Porte, Évêché",43.95,4.81', 'B,Université,43.94,4.82']),
    'trips.txt': file(['route_id,service_id,trip_id,trip_headsign', ...trips.map((id) => `R,S,${id},UNIVERSITÉ`)]),
    'stop_times.txt': file([
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
      ...trips.flatMap((id) => [`${id},08:00:00,08:00:00,A,1`, `"${id}",08:10:00,08:10:00,B,2`]),
    ]),
    'calendar.txt': file(['service_id,monday,start_date,end_date', 'S,1,20261101,20261231']),
    'shapes.txt': file(['not,read']),
  });
  const options = { line: (get: (col: string) => string) => get('route_short_name') };
  const whole = parseFeed(zip, options);
  expect(whole.trips).toHaveLength(4000);
  expect(whole.trips[3999]).toMatchObject({
    id: 'trip-é3999',
    stops: [
      ['A', 28_800],
      ['B', 29_400],
    ],
  });
  expect(whole.stopNames).toEqual({ A: 'Porte, Évêché', B: 'Université' });
  expect({ ...(await readFeed(zip, options)), fetchedAt: 0 }).toEqual({ ...whole, fetchedAt: 0 });
});
