import { File, Paths } from 'expo-file-system';
import { strToU8, zipSync } from 'fflate';
import { flush, freshModule, mockFetch } from '../../../tests/helpers';
import { busStops, lineColor, nearestStop, nearestStopServing, nextDepartures, parseGtfs, stopDepartures } from '../bus';
import { inseeOf, keepZouTrips, mergeZouFeeds, parseZouFeed, stopLabel, withZou, ZOU_FEEDS } from '../zou';
import { parisEpoch } from '../time';

const csv = (rows: string[][]) => rows.map((r) => r.join(',')).join('\r\n');
const zip = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));

const calendar = csv([
  ['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'],
  ['S1', '1', '1', '1', '1', '1', '0', '0', '20261101', '20270630'],
]);

/**
 * A ZOU!-like regional feed: line 905 Carpentras → Avignon (Université, next to ORIZO's), a 905 trip that stays in
 * Carpentras (it meets the first one there: a feeder), line 999 that never meets them, a train, and an on-demand stop
 * without a time.
 */
function zouZip() {
  return zip({
    'routes.txt': csv([
      ['route_id', 'agency_id', 'route_short_name', 'route_long_name', 'route_type', 'route_color', 'route_text_color'],
      ['R905', 'A', '905', '905 _ Avignon - Carpentras', '3', 'E47F0B', 'FFFFFF'],
      ['R999', 'A', '999', 'Gap - Digne', '3', 'E47F0B', 'FFFFFF'],
      ['TER', 'A', 'K4', 'Lyon - Avignon', '2', 'BF005F', 'FFFFFF'],
    ]),
    'stops.txt': csv([
      ['stop_id', 'stop_code', 'stop_name', 'stop_desc', 'stop_lon', 'stop_lat', 'location_type', 'parent_station'],
      ['ZOP:00100-8403100', '', 'Gare Routière', '', '5.0500', '44.0500', '0', ''],
      ['ZOP:00101-8403100', '', 'Collège', '', '5.0400', '44.0450', '0', ''],
      ['ZOP:00245-8400700', '', 'Université', '', '4.81927', '43.94948', '0', ''],
      ['ZOP:00300-8400700', '', 'PEM Gare Routière', '', '4.8080', '43.9415', '0', ''],
      ['ZOP:00400-0507000', '', 'Gare Routière', '', '6.0800', '44.5600', '0', ''],
      ['ZOP:00401-0507000', '', 'Lycée', '', '6.0700', '44.5550', '0', ''],
      ['ZOP:00500-8400700', '', 'Gare SNCF', '', '4.8050', '43.9420', '0', ''],
    ]),
    'trips.txt': csv([
      ['route_id', 'service_id', 'trip_id', 'trip_headsign'],
      ['R905', 'S1', 'T1', 'Avignon'],
      ['R905', 'S1', 'T2', 'Collège'],
      ['R999', 'S1', 'T3', 'Gap'],
      ['TER', 'S1', 'T4', 'Avignon Centre'],
    ]),
    'stop_times.txt': csv([
      ['trip_id', 'arrival_time', 'departure_time', 'start_pickup_drop_off_window', 'stop_id', 'stop_sequence'],
      ['T1', '07:00:00', '07:00:00', '', 'ZOP:00100-8403100', '0'],
      ['T1', '', '', '06:50:00', 'ZOP:00101-8403100', '1'], // on demand: no time
      ['T1', '07:40:00', '07:40:00', '', 'ZOP:00300-8400700', '2'],
      ['T1', '07:50:00', '07:50:00', '', 'ZOP:00245-8400700', '3'],
      ['T2', '12:00:00', '12:00:00', '', 'ZOP:00100-8403100', '0'],
      ['T2', '12:10:00', '12:10:00', '', 'ZOP:00101-8403100', '1'],
      ['T3', '09:00:00', '09:00:00', '', 'ZOP:00400-0507000', '0'],
      ['T3', '09:20:00', '09:20:00', '', 'ZOP:00401-0507000', '1'],
      ['T4', '08:00:00', '08:00:00', '', 'ZOP:00100-8403100', '0'],
      ['T4', '08:30:00', '08:30:00', '', 'ZOP:00500-8400700', '1'],
    ]),
    'calendar.txt': calendar,
    'calendar_dates.txt': csv([['service_id', 'date', 'exception_type']]),
  });
}

/** Two ORIZO stops: Université (where ZOU! 905 stops too) and Grand Avignon, line C3 between them. */
function orizoZip() {
  return zip({
    'routes.txt': csv([
      ['route_id', 'route_short_name', 'route_color', 'route_text_color'],
      ['RC3', 'C3', 'E30613', 'FFFFFF'],
    ]),
    'stops.txt': csv([
      ['stop_id', 'stop_name', 'stop_lat', 'stop_lon'],
      ['601', 'Université', '43.949334', '4.819412'],
      ['700', 'Grand Avignon', '43.9102', '4.8873'],
    ]),
    'trips.txt': csv([
      ['route_id', 'service_id', 'trip_id', 'trip_headsign'],
      ['RC3', 'S1', 'c3', 'GRAND AVIGNON'],
    ]),
    'stop_times.txt': csv([
      ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence'],
      ['c3', '08:00:00', '08:00:00', '601', '1'],
      ['c3', '08:20:00', '08:20:00', '700', '2'],
    ]),
    'calendar.txt': calendar,
  });
}

describe('stop labels', () => {
  it('reads the commune code from the stop ID', () => {
    expect(inseeOf('ZOP:00245-8400700')).toBe('84007');
    expect(inseeOf('zou-exp:ZOE:10001-1300100')).toBe('13001');
    expect(inseeOf('1782')).toBeNull();
  });

  it('adds the commune to the name, unless the name says it already', () => {
    expect(stopLabel('ZOP:00100-8403100', 'Gare Routière')).toBe('Gare Routière (Carpentras)');
    expect(stopLabel('ZOP:00100-8403100', 'Carpentras - Pôle d’échanges')).toBe('Carpentras - Pôle d’échanges');
    expect(stopLabel('ZOP:00400-0507000', 'Gare Routière')).toBe('Gare Routière (05070)'); // commune not listed
    expect(stopLabel('1782', 'Bramo Set')).toBe('Bramo Set');
    // Only as whole words: Apt isn't in "Saint Baptiste".
    expect(stopLabel('ZOP:00001-8400300', 'Saint Baptiste')).toBe('Saint Baptiste (Apt)');
    expect(stopLabel('ZOP:00001-8400300', 'Apt - Gare')).toBe('Apt - Gare');
  });
});

describe('parseZouFeed', () => {
  const zou = parseZouFeed(zouZip(), 'zou-prox:');

  it('keeps the coach trips that call in Avignon or meet them, with prefixed IDs', () => {
    expect(zou.trips.map((t) => t.id)).toEqual(['zou-prox:T1', 'zou-prox:T2']); // not line 999 or the train
    expect(zou.trips[0]).toMatchObject({ line: '905', network: 'zou', service: 'zou-prox:S1', headsign: 'Avignon' });
    expect(Object.keys(zou.calendar)).toEqual(['zou-prox:S1']);
  });

  it('skips on-demand stops without a time', () => {
    expect(zou.trips[0].stops.map(([id]) => zou.stopNames[id])).toEqual([
      'Gare Routière (Carpentras)',
      'PEM Gare Routière (Avignon)',
      'Université (Avignon)',
    ]);
  });

  it('keys the line colours by network', () => {
    expect(zou.lineColors).toEqual({ 'ZOU 905': { bg: '#E47F0B', text: '#FFFFFF' } });
  });

  it('remembers the GTFS name of each label it uses', () => {
    expect(zou.baseNames).toEqual({
      'Collège (Carpentras)': 'Collège',
      'Gare Routière (Carpentras)': 'Gare Routière',
      'PEM Gare Routière (Avignon)': 'PEM Gare Routière',
      'Université (Avignon)': 'Université',
    });
  });

  it('merges several feeds', () => {
    const both = mergeZouFeeds([zou, parseZouFeed(zouZip(), 'zou-exp:')]);
    expect(both.trips.map((t) => t.id)).toEqual(['zou-prox:T1', 'zou-prox:T2', 'zou-exp:T1', 'zou-exp:T2']);
    expect(Object.keys(both.calendar)).toEqual(['zou-prox:S1', 'zou-exp:S1']);
    expect(both.stopCoords['Université (Avignon)']).toEqual(zou.stopCoords['Université (Avignon)']);
  });
});

describe('keepZouTrips', () => {
  // Stop ID = name; Carpentras ≈ 23 km from Avignon, Gap ≈ 150 km.
  const coords: Record<string, [number, number]> = {
    'Université-8400700': [43.9494, 4.8193],
    'Carpentras-8403100': [44.05, 5.05],
    'L’Isle-8405400': [43.919, 5.051],
    'Gap-0507000': [44.56, 6.08],
    'Digne-0407000': [44.09, 6.23],
    'Sisteron-0420900': [44.2, 5.94],
  };
  const stop = (id: string) => ({ name: id, coords: coords[id] });

  it('keeps the trips to Avignon and the ones that meet them near Avignon, not the others', () => {
    const trips = [
      ['Carpentras-8403100', 'Université-8400700'], // to Avignon
      ['Gap-0507000', 'Université-8400700'], // to Avignon, from far away
      ['L’Isle-8405400', 'Carpentras-8403100'], // meets the first one in Carpentras: a feeder
      ['Digne-0407000', 'Gap-0507000'], // meets the second one only in Gap, 150 km away
      ['Digne-0407000', 'Sisteron-0420900'], // never meets them
    ];
    expect(keepZouTrips(trips, stop)).toEqual([true, true, true, false, false]);
  });
});

describe('withZou', () => {
  const orizo = parseGtfs(orizoZip());
  const zou = parseZouFeed(zouZip(), 'zou-prox:');
  const tt = withZou(orizo, zou);
  const day = '2026-12-09'; // Wednesday

  it('returns the ORIZO timetable itself without ZOU!, and caches the merge', () => {
    expect(withZou(orizo, null)).toBe(orizo);
    expect(withZou(orizo, zou)).toBe(tt);
  });

  it('gives a ZOU! stop next to the ORIZO stop of the same name its name', () => {
    const names = busStops(tt);
    expect(names.map((s) => s.name)).toEqual([
      'Collège (Carpentras)',
      'Gare Routière (Carpentras)',
      'Grand Avignon',
      'PEM Gare Routière (Avignon)',
      'Université',
    ]);
    expect(names.find((s) => s.name === 'Université')!.lines).toEqual(['C3', 'ZOU! 905']);
    expect(tt.stopCoords['Université']).toEqual(orizo.stopCoords['Université']);
  });

  it('keeps apart a ZOU! stop with the name of an ORIZO stop somewhere else', () => {
    // A name that already says the town keeps no suffix: here it is also an ORIZO stop's, 25 km away.
    const id = 'zou-prox:ZOP:00100-8403100';
    const same = {
      ...zou,
      stopNames: { ...zou.stopNames, [id]: 'Grand Avignon' },
      stopCoords: { ...zou.stopCoords, 'Grand Avignon': [44.05, 5.05] as [number, number] },
      baseNames: { ...zou.baseNames, 'Grand Avignon': 'Grand Avignon' },
    };
    const both = withZou(orizo, same);
    expect(both.stopNames[id]).toBe('Grand Avignon (Carpentras)');
    expect(both.stopCoords['Grand Avignon (Carpentras)']).toEqual([44.05, 5.05]);
    expect(both.stopCoords['Grand Avignon']).toEqual(orizo.stopCoords['Grand Avignon']);
  });

  it('finds the city bus stop rather than the coach stop next to it, and the coach stop where there is only that', () => {
    const near = {
      ...zou,
      stopCoords: { ...zou.stopCoords, 'PEM Gare Routière (Avignon)': [43.9495, 4.8196] as [number, number] },
    };
    const both = withZou(orizo, near);
    const all = Object.keys(both.stopCoords);
    expect(nearestStop(both, all, [43.9495, 4.8196])?.name).toBe('Université');
    expect(nearestStop(both, all, [44.0501, 5.0501])?.name).toBe('Gare Routière (Carpentras)');
  });

  it('nearestStopServing: only stops where riders can get on', () => {
    const at: [number, number] = [43.9415, 4.808];
    expect(nearestStopServing(tt, at, ['Université'], 1200)?.from).toBe('PEM Gare Routière (Avignon)');
    const noPickup = { ...tt, trips: tt.trips.map((x) => (x.network === 'zou' ? { ...x, noPickup: [1] } : x)) };
    expect(nearestStopServing(noPickup, at, ['Université'], 1200)).toBeNull();
  });

  it('keeps ORIZO’s version and date, so its cache logic is unchanged', () => {
    expect(tt.version).toBe(orizo.version);
    expect(tt.fetchedAt).toBe(orizo.fetchedAt);
  });

  it('lists ZOU! departures with the ORIZO ones, without realtime', () => {
    const now = parisEpoch(day, 6 * 60 + 50);
    const [d] = nextDepartures(tt, null, 'Gare Routière (Carpentras)', 'Université', now);
    expect(d).toMatchObject({ line: '905', network: 'zou', realtime: false, headsign: 'Avignon' });
    expect(d.arrival - d.scheduled).toBe(50 * 60_000);
    expect(lineColor(tt, d)).toEqual({ bg: '#E47F0B', text: '#FFFFFF' });
    const atUni = stopDepartures(tt, null, 'Université', parisEpoch(day, 7 * 60 + 55));
    expect(atUni.map((x) => x.line)).toEqual(['C3']); // the 905 ends there
  });
});

describe('loadZouTimetable', () => {
  const fresh = () => freshModule(() => require('../zou') as typeof import('../zou'));
  const cache = () => new File(Paths.document, 'zou-timetable.json');

  it('downloads nothing until asked, then both feeds, and caches them', async () => {
    const { loadZouTimetable } = fresh();
    const fetch = mockFetch(() => new Response(zouZip()));
    await expect(loadZouTimetable()).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    const tt = await loadZouTimetable({ fetchIfMissing: true });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(ZOU_FEEDS.map((f) => f.url));
    expect(tt!.trips.map((t) => t.id)).toEqual(['zou-prox:T1', 'zou-prox:T2', 'zou-exp:T1', 'zou-exp:T2']);
    expect(cache().exists).toBe(true);
    // A fresh start reads the cache.
    const again = fresh();
    mockFetch(() => new Response('', { status: 500 }));
    await expect(again.loadZouTimetable()).resolves.toMatchObject({ trips: tt!.trips });
  });

  it('refreshes a cache older than 14 days, and keeps it when that fails', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-09T08:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    const old = { ...mergeZouFeeds([parseZouFeed(zouZip(), 'zou-prox:')]), fetchedAt: Date.now() - 15 * 24 * 3600_000 };
    await cache().write(JSON.stringify(old));
    const { loadZouTimetable } = fresh();
    const fetch = mockFetch(() => new Response('', { status: 503 }));
    await expect(loadZouTimetable()).resolves.toMatchObject({ fetchedAt: old.fetchedAt });
    await loadZouTimetable();
    expect(fetch).toHaveBeenCalledTimes(1); // not retried right away
    jest.useRealTimers();
  });

  it('fails without a cache when the download fails, and downloads again only later or when asked', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-09T08:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    const { loadZouTimetable } = fresh();
    const fetch = mockFetch(() => new Response('', { status: 503 }));
    await expect(loadZouTimetable({ fetchIfMissing: true })).rejects.toThrow('503');
    await expect(loadZouTimetable({ fetchIfMissing: true })).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(loadZouTimetable({ fetchIfMissing: true, retry: true })).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledTimes(2);
    jest.setSystemTime(Date.now() + 11 * 60_000);
    await expect(loadZouTimetable({ fetchIfMissing: true })).rejects.toThrow('503');
    expect(fetch).toHaveBeenCalledTimes(3);
    jest.useRealTimers();
  });

  it('downloads for the caller that needs it even when another one, that doesn’t, asked first', async () => {
    const { loadZouTimetable } = fresh();
    const fetch = mockFetch(() => new Response(zouZip()));
    const [nowBar, widget, other] = await Promise.all([
      loadZouTimetable(),
      loadZouTimetable({ fetchIfMissing: true }),
      loadZouTimetable({ fetchIfMissing: true }),
    ]);
    expect(nowBar).toBeNull();
    expect(widget!.trips.length).toBe(4);
    expect(other).toBe(widget);
    expect(fetch).toHaveBeenCalledTimes(2); // one download of the two feeds
  });

  it('gives an old copy at once and renews it in the background', async () => {
    const old = { ...mergeZouFeeds([parseZouFeed(zouZip(), 'zou-prox:')]), fetchedAt: Date.now() - 15 * 24 * 3600_000 };
    await cache().write(JSON.stringify(old));
    const { loadZouTimetable } = fresh();
    let respond!: () => void;
    const gate = new Promise<void>((resolve) => (respond = resolve));
    mockFetch(() => gate.then(() => new Response(zouZip())));
    await expect(loadZouTimetable()).resolves.toMatchObject({ fetchedAt: old.fetchedAt }); // still downloading
    respond();
    await flush(30);
    expect((await loadZouTimetable())!.fetchedAt).toBeGreaterThan(old.fetchedAt);
  });
});
