// Timetable client of the demo mode: calls made with DEMO_TOKEN are answered from ./data.ts, every
// other call goes to the real client unchanged.
import type { createEdtClient } from '../edt-core';
import { demoFavoris, demoPersonalEvents, demoRoomEvents, demoSalles } from './data';
import { isDemoToken } from './index';

type EdtClient = ReturnType<typeof createEdtClient>;

export function withDemo(client: EdtClient): EdtClient {
  return {
    // Only used to sign in with a CAS ticket: never in demo mode.
    exchangeTicket: (ticket) => client.exchangeTicket(ticket),
    isTokenValid: async (token) => isDemoToken(token) || client.isTokenValid(token),
    getSalles: async (token) => (isDemoToken(token) ? demoSalles() : client.getSalles(token)),
    getRoomEvents: async (token, code) => (isDemoToken(token) ? demoRoomEvents(code) : client.getRoomEvents(token, code)),
    getFavoris: async (token) => (isDemoToken(token) ? demoFavoris() : client.getFavoris(token)),
    getFavoriEvents: async (token, favoriId) =>
      isDemoToken(token) ? demoPersonalEvents(favoriId) : client.getFavoriEvents(token, favoriId),
    getPersonalEvents: async (token) => (isDemoToken(token) ? demoPersonalEvents(defaultId()) : client.getPersonalEvents(token)),
  };
}

const defaultId = () => (demoFavoris().find((f) => f.defaut) ?? demoFavoris()[0]).id;
