import { destinationOf, initialDestination } from '../itinerary';

const prefs = { homeStop: 'Home', centreStop: 'St Lazare' as const, campusStop: 'Agrosciences' as const };

test('a campus stands for the stop chosen for it only', () => {
  expect(destinationOf('St Lazare', prefs)).toEqual({ kind: 'centre' });
  expect(destinationOf('Agrosciences', prefs)).toEqual({ kind: 'agroparc' });
  expect(destinationOf('Grand Avignon', prefs)).toEqual({ kind: 'stop', name: 'Grand Avignon' });
  expect(destinationOf('Université', prefs)).toEqual({ kind: 'stop', name: 'Université' });
});

test('opens on the stop asked for, else Centre-ville, else Agroparc from Centre-ville', () => {
  expect(initialDestination('St Lazare', 'Grand Avignon', prefs)).toEqual({ kind: 'stop', name: 'Grand Avignon' });
  expect(initialDestination(undefined, undefined, prefs)).toEqual({ kind: 'centre' });
  expect(initialDestination('St Lazare', undefined, prefs)).toEqual({ kind: 'agroparc' });
  expect(initialDestination('Université', undefined, prefs)).toEqual({ kind: 'agroparc' });
  expect(initialDestination(undefined, undefined, { ...prefs, homeStop: 'St Lazare' })).toEqual({ kind: 'agroparc' });
});
