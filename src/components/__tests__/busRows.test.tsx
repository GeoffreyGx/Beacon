// Bus rows with a real planner: the now bar's bus card and the pinned rows of the bus widget.
import { render, screen } from '@testing-library/react-native';
import { setLang } from '../../../tests/i18n';
import type { BusTrip, Departure, Timetable } from '../../lib/bus';
import { t } from '../../lib/i18n';
import { parisEpoch } from '../../lib/time';
import { Departures } from '../../widgets/BusWidget';
import { BusCard } from '../NowBar';

jest.mock('../../lib/gtfsRt', () => ({ fetchRealtime: jest.fn() }));

const at = (minutes: number) => parisEpoch('2026-12-09', minutes); // Wednesday
const trip = (id: string, line: string, stops: [string, number][]): BusTrip => ({
  id,
  line,
  service: 'WEEK',
  limited: false,
  headsign: stops[stops.length - 1][0],
  stops: stops.map(([name, m]) => [name, m * 60]),
});
const STOPS: Record<string, [number, number]> = { Home: [43.97, 4.7], Magnanen: [43.94, 4.815], 'Grand Avignon': [43.91, 4.89] };
const timetable = (trips: BusTrip[]): Timetable => ({
  version: 1,
  fetchedAt: 0,
  lineColors: {},
  stopNames: Object.fromEntries(Object.keys(STOPS).map((n) => [n, n])),
  stopCoords: STOPS,
  trips,
  calendar: { WEEK: { days: [true, true, true, true, true, false, false], start: '2026-11-01', end: '2026-12-31' } },
  added: {},
  removed: {},
});
const L1 = trip('l1', 'L1', [
  ['Home', 480],
  ['Magnanen', 495],
]);
const C3 = trip('c3', 'C3', [
  ['Magnanen', 500],
  ['Grand Avignon', 520],
]);
const plan = { kind: 'toCampus' as const, from: 'Home', to: 'Grand Avignon' };

beforeEach(() => setLang('fr'));

test('now bar: no direct bus → the journey with a change, not "no bus"', async () => {
  await render(<BusCard plan={plan} timetable={timetable([L1, C3])} error={null} rt={null} now={at(470)} />);
  expect(screen.getByText('L1')).toBeOnTheScreen();
  expect(screen.getByText('+1')).toBeOnTheScreen();
  expect(screen.getByText(t('duration.min', { m: 10 }))).toBeOnTheScreen();
  expect(screen.queryByText(t('now.noBus'))).toBeNull();
});

test('now bar: says there is no bus when nothing goes there', async () => {
  await render(<BusCard plan={plan} timetable={timetable([L1])} error={null} rt={null} now={at(470)} />);
  expect(screen.getByText(t('now.noBus'))).toBeOnTheScreen();
});

test('bus widget: a pinned direct bus says which campus it goes to', async () => {
  const departure: Departure = {
    tripId: 'c3',
    line: 'C3',
    scheduled: at(500),
    expected: at(500),
    arrival: at(520),
    realtime: false,
    canceled: false,
    limited: false,
    headsign: 'Terminus',
  };
  await render(
    <Departures
      pinned={[{ to: 'Grand Avignon', departure }]}
      others={[]}
      limited={false}
      now={at(470)}
      timetable={timetable([C3])}
      onOpen={jest.fn()}
      campusName={() => 'Agroparc'}
    />,
  );
  expect(screen.getByText(t('bus.pinnedTo', { stop: 'Agroparc' }))).toBeOnTheScreen();
  expect(screen.getByText(/Terminus/)).toBeOnTheScreen();
});
