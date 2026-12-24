import type { BusTrip, Network, Timetable } from '../bus';
import type { RealtimeFeed } from '../gtfsRt';
import { journeyChain, journeySteps, planJourneys, walk, type Journey, type RideLeg } from '../journey';
import { parisEpoch } from '../time';

const DAY = '2026-12-09'; // Wednesday
const at = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return parisEpoch(DAY, h * 60 + m);
};
const hhmm = (ms: number) =>
  new Date(ms).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

/** Stops (ID = name) with their coordinates. Université ↔ St Lazare ≈ 170 m, Gare Centre ↔ PEM ≈ 160 m. */
const STOPS: Record<string, [number, number]> = {
  Home: [43.97, 4.7],
  'Gare Centre': [43.9424, 4.8066],
  'PEM Gare Routière (Avignon)': [43.9415, 4.808],
  Université: [43.9494, 4.8193],
  'St Lazare': [43.9509, 4.8195],
  'Grand Avignon': [43.9102, 4.8873],
  'Gare Routière (Carpentras)': [44.05, 5.05],
};

const sec = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 3600 + m * 60;
};
function trip(id: string, line: string, stops: [string, string][], network?: Network): BusTrip {
  return {
    id,
    line,
    service: 'WEEK',
    limited: false,
    headsign: stops[stops.length - 1][0],
    stops: stops.map(([name, t]) => [name, sec(t)]),
    ...(network && { network }),
  };
}

function timetable(trips: BusTrip[], stops = STOPS): Timetable {
  return {
    version: 6,
    fetchedAt: 0,
    lineColors: {},
    stopNames: Object.fromEntries(Object.keys(stops).map((n) => [n, n])),
    stopCoords: stops,
    trips,
    calendar: { WEEK: { days: [true, true, true, true, true, false, false], start: '2026-11-01', end: '2026-12-31' } },
    added: {},
    removed: {},
  };
}

const stop = (name: string) => ({ kind: 'stop' as const, name });
const rides = (j: Journey) => j.legs.filter((l): l is RideLeg => l.kind === 'ride');
const summary = (j: Journey) =>
  j.legs.map((l) => (l.kind === 'ride' ? `${l.line} ${hhmm(l.departure)}-${hhmm(l.arrival)}` : `walk ${l.from}>${l.to}`));

const L1 = trip('l1', 'L1', [
  ['Home', '08:00'],
  ['Gare Centre', '08:15'],
]);
const L22 = trip('22', '22', [
  ['Gare Centre', '08:20'],
  ['Université', '08:28'],
]);
const SLOW = trip('slow', '9', [
  ['Home', '07:55'],
  ['Université', '08:40'],
]);
const ZOU = trip(
  'zou-prox:905',
  '905',
  [
    ['Gare Routière (Carpentras)', '07:00'],
    ['PEM Gare Routière (Avignon)', '07:45'],
    ['Université', '07:55'],
  ],
  'zou',
);
const C3 = (id: string, t: string, t2: string) =>
  trip(id, 'C3', [
    ['St Lazare', t],
    ['Grand Avignon', t2],
  ]);

describe('planJourneys', () => {
  it('finds a direct trip, leaving when the bus does (as maps apps show it)', () => {
    const [j, ...rest] = planJourneys(timetable([L1]), null, stop('Home'), stop('Gare Centre'), at('07:50'));
    expect(rest).toEqual([]);
    expect(summary(j)).toEqual(['L1 08:00-08:15']);
    expect(hhmm(j.departure)).toBe('08:00');
    expect(j.rides).toBe(1);
  });

  it('combines a ZOU! coach and an ORIZO bus, walking between two nearby stops', () => {
    const tt = timetable([ZOU, C3('c3a', '08:30', '08:50')]);
    const [j] = planJourneys(tt, null, stop('Gare Routière (Carpentras)'), stop('Grand Avignon'), at('06:50'));
    expect(summary(j)).toEqual(['905 07:00-07:55', 'walk Université>St Lazare', 'C3 08:30-08:50']);
    expect(rides(j).map((r) => r.network)).toEqual(['zou', 'orizo']);
    expect(rides(j)[0].stops).toEqual(['Gare Routière (Carpentras)', 'PEM Gare Routière (Avignon)', 'Université']);
    expect(j.walkMeters).toBe(walk(170).m);
  });

  it('offers a slower option with fewer transfers next to the fastest one', () => {
    const tt = timetable([L1, L22, SLOW]);
    const list = planJourneys(tt, null, stop('Home'), stop('Université'), at('07:50'));
    expect(list.map(summary)).toEqual([['9 07:55-08:40'], ['L1 08:00-08:15', '22 08:20-08:28']]);
  });

  it('lists the next departures, soonest first', () => {
    const tt = timetable([C3('c3a', '08:30', '08:50'), C3('c3b', '09:00', '09:20'), C3('c3c', '09:30', '09:50')]);
    const list = planJourneys(tt, null, stop('St Lazare'), stop('Grand Avignon'), at('08:00'), 2);
    expect(list.map(summary)).toEqual([['C3 08:30-08:50'], ['C3 09:00-09:20']]);
  });

  it('drops a journey that leaves earlier only to wait for the same connection', () => {
    const early = trip('early', 'A', [
      ['Gare Centre', '08:00'],
      ['Université', '08:10'],
    ]);
    const late = trip('late', 'A', [
      ['Gare Centre', '08:30'],
      ['Université', '08:40'],
    ]);
    const tt = timetable([early, late, C3('c3', '09:00', '09:20')]);
    const list = planJourneys(tt, null, stop('Gare Centre'), stop('Grand Avignon'), at('07:55'));
    expect(list.map(summary)).toEqual([['A 08:30-08:40', 'walk Université>St Lazare', 'C3 09:00-09:20']]);
  });

  it('starts from a position: walks to the stop first, reaching it when the bus leaves', () => {
    const here = { kind: 'point' as const, coords: [43.9705, 4.7] as [number, number], label: 'Ma position' };
    const [j] = planJourneys(timetable([L1]), null, here, stop('Gare Centre'), at('07:30'));
    const first = j.legs[0];
    expect(first).toMatchObject({ kind: 'walk', from: 'Ma position', to: 'Home' });
    expect(first.kind === 'walk' && first.end).toBe(at('08:00'));
  });

  it('walks when the destination is close, and drops the buses that arrive later', () => {
    const tt = timetable([
      trip('short', 'X', [
        ['Université', '08:20'],
        ['St Lazare', '08:22'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Université'), stop('St Lazare'), at('08:00'));
    expect(list.map(summary)).toEqual([['walk Université>St Lazare']]);
    expect(list[0].rides).toBe(0);
  });

  it('applies ORIZO realtime delays and cancellations, never to ZOU! coaches', () => {
    const tt = timetable([L1, L22, ZOU, C3('c3a', '08:30', '08:50'), C3('c3b', '09:00', '09:20')]);
    const rt: RealtimeFeed = {
      timestamp: 0,
      trips: new Map([
        ['l1', { canceled: false, stops: new Map([['Gare Centre', at('08:19')]]) }],
        ['c3a', { canceled: true, stops: new Map() }],
        ['zou-prox:905', { canceled: true, stops: new Map() }],
      ]),
    };
    const [direct] = planJourneys(tt, rt, stop('Home'), stop('Gare Centre'), at('07:50'));
    expect(summary(direct)).toEqual(['L1 08:00-08:19']);
    expect(rides(direct)[0].realtime).toBe(true);
    const [coach] = planJourneys(tt, rt, stop('Gare Routière (Carpentras)'), stop('Grand Avignon'), at('06:50'));
    expect(summary(coach)).toEqual(['905 07:00-07:55', 'walk Université>St Lazare', 'C3 09:00-09:20']);
    expect(rides(coach)[0].realtime).toBe(false);
  });

  it('can’t board at a skipped stop', () => {
    const tt = timetable([L1, SLOW]);
    const rt: RealtimeFeed = { timestamp: 0, trips: new Map([['l1', { canceled: false, stops: new Map([['Home', null]]) }]]) };
    const list = planJourneys(tt, rt, stop('Home'), stop('Gare Centre'), at('07:50'));
    expect(list).toEqual([]);
  });

  it('leaves as late as the connection allows, however many earlier buses make it', () => {
    const feeders = Array.from({ length: 11 }, (_, i) => {
      const m = (x: number) => `08:${String(x).padStart(2, '0')}`;
      return trip(`f${i}`, 'A', [
        ['Gare Centre', m(i * 5)],
        ['Université', m(i * 5 + 5)],
      ]);
    });
    const tt = timetable([...feeders, C3('c3', '09:00', '09:20')]);
    for (const count of [1, 5]) {
      const list = planJourneys(tt, null, stop('Gare Centre'), stop('Grand Avignon'), at('07:55'), count);
      expect(list.map(summary)).toEqual([['A 08:50-08:55', 'walk Université>St Lazare', 'C3 09:00-09:20']]);
    }
  });

  it('applies today’s realtime to today’s run only', () => {
    const tt = timetable([L1, C3('c3a', '08:30', '08:50')]);
    const tomorrow = 24 * 3600_000;
    const rt: RealtimeFeed = {
      timestamp: at('08:05'),
      trips: new Map([
        ['l1', { canceled: false, stops: new Map([['Gare Centre', at('08:19')]]) }],
        ['c3a', { canceled: true, stops: new Map() }],
      ]),
    };
    expect(planJourneys(tt, rt, stop('St Lazare'), stop('Grand Avignon'), at('08:00'))).toEqual([]);
    const [c3] = planJourneys(tt, rt, stop('St Lazare'), stop('Grand Avignon'), at('08:00') + tomorrow);
    expect(summary(c3)).toEqual(['C3 08:30-08:50']);
    const [l1] = planJourneys(tt, rt, stop('Home'), stop('Gare Centre'), at('07:50') + tomorrow);
    expect(summary(l1)).toEqual(['L1 08:00-08:15']);
    expect(rides(l1)[0].realtime).toBe(false);
  });

  it('finds nothing between a stop and itself', () => {
    const tt = timetable([
      C3('go', '08:30', '08:50'),
      trip('back', 'C3', [
        ['Grand Avignon', '08:55'],
        ['Université', '09:15'],
      ]),
    ]);
    expect(planJourneys(tt, null, stop('St Lazare'), stop('St Lazare'), at('08:00'))).toEqual([]);
  });

  it('finds nothing for an unknown stop', () => {
    expect(planJourneys(timetable([L1]), null, stop('Nowhere'), stop('Gare Centre'), at('07:50'))).toEqual([]);
  });
});

// Real cases around Avignon, checked against Google Maps (stop coordinates from the ORIZO and ZOU! GTFS).
describe('planJourneys like a maps app', () => {
  const REAL: Record<string, [number, number]> = {
    'Jules Ferry (Châteaurenard)': [43.88325, 4.84914],
    'Hôtel de Ville (Rognonas)': [43.899, 4.80334],
    Duffaut: [43.92105, 4.80472],
    Lopofa: [43.9357, 4.8044],
    Violette: [43.93749, 4.80465],
    'PEM Gare Routière (Avignon)': [43.94216, 4.80777],
    'Gare Centre': [43.94256, 4.8062],
    Echo: [43.93698, 4.81591],
    Ventoux: [43.94105, 4.81844],
    Magnanen: [43.94308, 4.81181],
    'Préfecture Chabran': [43.94859, 4.81963],
    Université: [43.94944, 4.81935],
    'Limbert/Remparts (Avignon)': [43.94382, 4.81457],
    'Gare Routière - SNCF (Cavaillon)': [43.83526, 5.04326],
    'P+R Agroparc': [43.90929, 4.89452],
    Montaigne: [43.91, 4.89107],
    Hôpital: [43.9182, 4.8042],
    Schuman: [43.92491, 4.80417],
    'Schumann (Avignon)': [43.92495, 4.80424],
    'Cap Sud': [43.93049, 4.83717],
    'Gare Routière (Apt)': [43.87464, 5.40177],
  };
  const real = (trips: BusTrip[]) => timetable(trips, REAL);
  const zou = (id: string, stops: [string, string][]) => trip(id, id.split('-')[0], stops, 'zou');

  it('Châteaurenard → Université: after a coach (no real time), a 3-minute margin besides the walk, as Google keeps', () => {
    const tt = real([
      zou('707-e', [
        ['Jules Ferry (Châteaurenard)', '06:50'],
        ['Duffaut', '07:08'],
        ['PEM Gare Routière (Avignon)', '07:25'],
      ]),
      // 2 min on foot to Gare Centre: 07:30 leaves too little margin.
      trip('09-e', '09', [
        ['Gare Centre', '07:30'],
        ['Préfecture Chabran', '07:38'],
      ]),
      trip('c2-e', 'C2', [
        ['Duffaut', '07:19'],
        ['Université', '07:48'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Jules Ferry (Châteaurenard)'), stop('Université'), at('06:30'));
    expect(list.map(summary)).toEqual([['707 06:50-07:08', 'C2 07:19-07:48']]);
  });

  it('Apt → Université: 3 minutes at the same stop are enough after a coach, 2 are not', () => {
    const tt = real([
      zou('915-f', [
        ['Gare Routière (Apt)', '07:00'],
        ['Cap Sud', '08:22'],
        ['Magnanen', '08:30'],
      ]),
      trip('c3-f', 'C3', [
        ['Cap Sud', '08:24'],
        ['Université', '08:35'],
      ]),
      trip('c2-f', 'C2', [
        ['Magnanen', '08:33'],
        ['Université', '08:40'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Gare Routière (Apt)'), stop('Université'), at('07:00'));
    expect(list.map(summary)).toEqual([['915 07:00-08:30', 'C2 08:33-08:40']]);
  });

  it('Châteaurenard → Université at 08:50: stays on the coach to the stop where the bus is boarded without walking', () => {
    const tt = real([
      zou('707-g', [
        ['Jules Ferry (Châteaurenard)', '08:50'],
        ['Duffaut', '09:08'],
        ['Schumann (Avignon)', '09:12'],
        ['PEM Gare Routière (Avignon)', '09:30'],
      ]),
      trip('c2-g', 'C2', [
        ['Hôpital', '09:18'], // 400 m from Duffaut
        ['Schuman', '09:22'], // 10 m from the coach stop
        ['Université', '09:42'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Jules Ferry (Châteaurenard)'), stop('Université'), at('08:40'));
    expect(list.map(summary)).toEqual([['707 08:50-09:12', 'walk Schumann (Avignon)>Schuman', 'C2 09:22-09:42']]);
  });

  it('from a position, boards at the nearest stop of the route even if the bus calls at another one first', () => {
    const tt = timetable([
      trip('x', 'X', [
        ['Université', '08:00'],
        ['St Lazare', '08:02'],
        ['Grand Avignon', '08:30'],
      ]),
    ]);
    const here = { kind: 'point' as const, coords: [43.9511, 4.8196] as [number, number], label: 'Ma position' };
    const [j] = planJourneys(tt, null, here, stop('Grand Avignon'), at('07:50'));
    expect(summary(j)).toEqual(['walk Ma position>St Lazare', 'X 08:02-08:30']);
    expect(j.walkMeters).toBeLessThan(50);
  });

  it('Châteaurenard → Université: not the coach leaving Avignon, which lets no one off in town', () => {
    const tt = real([
      zou('707-d', [
        ['Jules Ferry (Châteaurenard)', '06:50'],
        ['Duffaut', '07:08'],
        ['PEM Gare Routière (Avignon)', '07:25'],
      ]),
      {
        ...zou('905-d', [
          ['PEM Gare Routière (Avignon)', '07:30'],
          ['Magnanen', '07:32'],
          ['Université', '07:36'],
        ]),
        noDropOff: [1, 2],
      },
      trip('c2-d', 'C2', [
        ['Duffaut', '07:20'],
        ['Université', '07:48'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Jules Ferry (Châteaurenard)'), stop('Université'), at('06:30'));
    expect(list.map(summary)).toEqual([['707 06:50-07:08', 'C2 07:20-07:48']]);
  });

  it('Châteaurenard → Université: no 4-vehicle chain to arrive 3 minutes sooner', () => {
    const tt = real([
      zou('707-a', [
        ['Jules Ferry (Châteaurenard)', '09:20'],
        ['Hôtel de Ville (Rognonas)', '09:31'],
        ['Duffaut', '09:38'],
        ['PEM Gare Routière (Avignon)', '09:55'],
      ]),
      zou('705-a', [
        ['Hôtel de Ville (Rognonas)', '09:36'],
        ['PEM Gare Routière (Avignon)', '09:53'],
      ]),
      zou('907-a', [
        ['PEM Gare Routière (Avignon)', '09:55'],
        ['Magnanen', '09:57'],
      ]),
      trip('09-a', '09', [
        ['Magnanen', '10:00'],
        ['Préfecture Chabran', '10:05'],
      ]),
      trip('c2-a', 'C2', [
        ['Duffaut', '09:47'],
        ['Université', '10:10'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Jules Ferry (Châteaurenard)'), stop('Université'), at('09:00'));
    expect(list.map(summary)).toEqual([['707 09:20-09:38', 'C2 09:47-10:10']]);
  });

  const cavaillon = (c3: [string, string]) =>
    real([
      zou('907-b', [
        ['Gare Routière - SNCF (Cavaillon)', '07:11'],
        ['P+R Agroparc', '07:35'],
        ['Limbert/Remparts (Avignon)', '08:03'],
      ]),
      trip('c3-b', 'C3', [
        ['P+R Agroparc', c3[0]],
        ['Université', c3[1]],
      ]),
    ]);

  it('Cavaillon → Université: a bus to the campus rather than 13 minutes on foot, when it’s no slower', () => {
    const list = planJourneys(
      cavaillon(['07:39', '08:10']),
      null,
      stop('Gare Routière - SNCF (Cavaillon)'),
      stop('Université'),
      at('07:00'),
    );
    expect(list.map(summary)).toEqual([['907 07:11-07:35', 'C3 07:39-08:10']]);
  });

  it('…and the walk from the coach stop too when the bus arrives later', () => {
    const list = planJourneys(
      cavaillon(['07:52', '08:23']),
      null,
      stop('Gare Routière - SNCF (Cavaillon)'),
      stop('Université'),
      at('07:00'),
    );
    expect(list.map(summary)).toEqual([
      ['907 07:11-08:03', 'walk Limbert/Remparts (Avignon)>Université'],
      ['907 07:11-07:35', 'C3 07:52-08:23'],
    ]);
  });

  it('Châteaurenard → Montaigne: no third vehicle and 12 minutes on foot to arrive 10 minutes sooner', () => {
    const tt = real([
      zou('707-c', [
        ['Jules Ferry (Châteaurenard)', '07:15'],
        ['Lopofa', '07:41'],
        ['PEM Gare Routière (Avignon)', '07:50'],
      ]),
      trip('06-c', '06', [
        ['Violette', '07:47'],
        ['Echo', '07:50'],
      ]),
      trip('c3-c', 'C3', [
        ['Ventoux', '08:03'],
        ['Montaigne', '08:31'],
      ]),
      trip('04-c', '04', [
        ['Gare Centre', '07:59'],
        ['Montaigne', '08:41'],
      ]),
    ]);
    const list = planJourneys(tt, null, stop('Jules Ferry (Châteaurenard)'), stop('Montaigne'), at('07:00'));
    expect(list.map(summary)).toEqual([['707 07:15-07:50', 'walk PEM Gare Routière (Avignon)>Gare Centre', '04 07:59-08:41']]);
  });
});

describe('journeySteps', () => {
  it('tells the journey step by step: walk, wait, ride, transfer, arrival', () => {
    const tt = timetable([ZOU, C3('c3a', '08:30', '08:50')]);
    const here = { kind: 'point' as const, coords: [44.051, 5.05] as [number, number], label: 'Ma position' };
    const [j] = planJourneys(tt, null, here, stop('Grand Avignon'), at('06:30'));
    const steps = journeySteps(j, 'Ma position', 'Campus Agroparc');
    expect(steps.map((s) => `${s.kind} ${hhmm(s.time)}`)).toEqual([
      'start 06:58',
      'walk 06:58',
      'ride 07:00',
      'alight 07:55',
      'walk 07:55',
      'wait 07:57', // 170 m: 2 min 57 s on foot
      'ride 08:30',
      'alight 08:50',
      'arrive 08:50',
    ]);
    expect(steps[1]).toMatchObject({ to: 'Gare Routière (Carpentras)', minutes: 2, final: false });
    expect(steps[3]).toMatchObject({ stop: 'Université', transfer: true });
    expect(steps[4]).toMatchObject({ to: 'St Lazare', minutes: 3, final: false });
    expect(steps[5]).toMatchObject({ minutes: 32, stop: 'St Lazare' });
    expect(steps[6]).toMatchObject({ minutes: 20 });
    expect(steps[7]).toMatchObject({ stop: 'Grand Avignon', transfer: false });
    expect(steps[8]).toMatchObject({ place: 'Campus Agroparc' });
  });
});

describe('journeyChain', () => {
  it('lists walks, lines and the waits at transfers, not the margin before the first vehicle', () => {
    const tt = timetable([ZOU, C3('c3a', '08:30', '08:50')]);
    const here = { kind: 'point' as const, coords: [44.051, 5.05] as [number, number], label: 'Ma position' };
    const [j] = planJourneys(tt, null, here, stop('Grand Avignon'), at('06:30'));
    expect(journeyChain(j).map((i) => (i.kind === 'ride' ? `${i.kind} ${i.leg.line}` : `${i.kind} ${i.minutes}`))).toEqual([
      'walk 2',
      'ride 905',
      'walk 3',
      'wait 32',
      'ride C3',
    ]);
  });

  it('shows the shortest change (2 minutes at the same stop), and nothing but the line for a direct trip', () => {
    const L22B = trip('22b', '22', [
      ['Gare Centre', '08:17'],
      ['Université', '08:25'],
    ]);
    const [j] = planJourneys(timetable([L1, L22B]), null, stop('Home'), stop('Université'), at('07:50'));
    expect(journeyChain(j).map((i) => (i.kind === 'ride' ? i.leg.line : `${i.kind} ${i.minutes}`))).toEqual([
      'L1',
      'wait 2',
      '22',
    ]);
    const [direct] = planJourneys(timetable([L1]), null, stop('Home'), stop('Gare Centre'), at('07:50'));
    expect(journeyChain(direct).map((i) => i.kind)).toEqual(['ride']);
  });
});
