import { fireEvent, render, screen } from '@testing-library/react-native';
import { setLang } from '../../../tests/i18n';
import type { Timetable } from '../../lib/bus';
import { t } from '../../lib/i18n';
import type { Journey } from '../../lib/journey';
import { parisEpoch } from '../../lib/time';
import { JourneySheet } from '../Journey';

const at = (minutes: number) => parisEpoch('2026-12-09', minutes);
const tt = { lineColors: {} } as unknown as Timetable;
const journey: Journey = {
  legs: [
    {
      kind: 'ride',
      network: 'orizo',
      line: 'C3',
      headsign: 'Grand Avignon',
      limited: false,
      tripId: 'c3',
      stops: ['St Lazare', 'Gare Centre', 'Grand Avignon'],
      departure: at(480),
      arrival: at(500),
      scheduled: at(480),
      realtime: false,
    },
  ],
  departure: at(480),
  arrival: at(500),
  rides: 1,
  walkMeters: 0,
};

test('the list of stops is a button that screen readers can reach', async () => {
  await setLang('fr');
  await render(<JourneySheet journey={journey} tt={tt} from="St Lazare" to="Grand Avignon" onClose={jest.fn()} />);
  const button = screen.getByRole('button', { name: t('journey.showStops') });
  // No `accessible` ancestor: it would merge the button into one element.
  for (let node = button.parent; node; node = node.parent) expect(node.props.accessible).not.toBe(true);
  await fireEvent.press(button);
  expect(screen.getByText('Gare Centre')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^08:00, C3, /)).toBeOnTheScreen();
});
