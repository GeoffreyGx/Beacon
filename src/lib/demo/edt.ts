// Timetable client of the demo mode: calls made with DEMO_TOKEN are answered from ./data.ts, every
// other call goes to the real client unchanged. ICS exports have no token: demo ones are recognized by
// their key (DEMO_HASH_PREFIX), which only the demo timetables hand out.
import type { createEdtClient, Timetable } from '../edt-core';
import { toIcs } from '../ics';
import { demoFavoris, demoPersonalEvents, demoRoomEvents, demoSalles } from './data';
import { isDemoToken } from './index';

type EdtClient = ReturnType<typeof createEdtClient>;

/** Export key of a demo timetable: this prefix + the favori id. */
export const DEMO_HASH_PREFIX = 'beacon-demo-export-';
const DAY_MS = 86_400_000;

const demoTimetable = (favoriId: number): Timetable => ({
  events: demoPersonalEvents(favoriId),
  hashUrl: `${DEMO_HASH_PREFIX}${favoriId}`,
});

function demoIcs(hashUrl: string): string {
  const id = Number(hashUrl.slice(DEMO_HASH_PREFIX.length));
  const favori = demoFavoris().find((f) => f.id === id) ?? demoFavoris()[0];
  const now = Date.now();
  return toIcs({
    name: favori.name,
    validFrom: now - 90 * DAY_MS,
    validUntil: now + 90 * DAY_MS,
    events: demoPersonalEvents(favori.id),
  });
}

export function withDemo(client: EdtClient): EdtClient {
  return {
    // Only used to sign in with a CAS ticket: never in demo mode.
    exchangeTicket: (ticket) => client.exchangeTicket(ticket),
    isTokenValid: async (token) => isDemoToken(token) || client.isTokenValid(token),
    getSalles: async (token) => (isDemoToken(token) ? demoSalles() : client.getSalles(token)),
    getRoomEvents: async (token, code) => (isDemoToken(token) ? demoRoomEvents(code) : client.getRoomEvents(token, code)),
    getFavoris: async (token) => (isDemoToken(token) ? demoFavoris() : client.getFavoris(token)),
    getFavoriEvents: async (token, favoriId) =>
      isDemoToken(token) ? demoTimetable(favoriId) : client.getFavoriEvents(token, favoriId),
    getPersonalEvents: async (token) => (isDemoToken(token) ? demoTimetable(defaultId()) : client.getPersonalEvents(token)),
    getIcs: async (hashUrl) => (hashUrl.startsWith(DEMO_HASH_PREFIX) ? demoIcs(hashUrl) : client.getIcs(hashUrl)),
  };
}

const defaultId = () => (demoFavoris().find((f) => f.defaut) ?? demoFavoris()[0]).id;
