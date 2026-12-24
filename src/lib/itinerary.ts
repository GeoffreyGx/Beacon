// The itinerary screen's destination: one of the two campuses (the stop chosen for it in the bus settings) or any
// stop.
import { samePlace, type CampusStop, type CentreStop } from './bus';

export type Destination = { kind: 'centre' } | { kind: 'agroparc' } | { kind: 'stop'; name: string };
type Prefs = { homeStop: string | null; centreStop: CentreStop; campusStop: CampusStop };

/** The choice standing for stop `name`: a campus only when it is the stop chosen for it, so the journeys go there. */
export function destinationOf(name: string, { centreStop, campusStop }: Prefs): Destination {
  if (name === centreStop) return { kind: 'centre' };
  if (name === campusStop) return { kind: 'agroparc' };
  return { kind: 'stop', name };
}

/** Destination when the screen opens: the stop asked for, else Centre-ville (Agroparc when starting from there). */
export function initialDestination(from: string | undefined, to: string | undefined, prefs: Prefs): Destination {
  if (to) return destinationOf(to, prefs);
  const start = from ?? prefs.homeStop;
  return start && samePlace(start, prefs.centreStop) ? { kind: 'agroparc' } : { kind: 'centre' };
}
