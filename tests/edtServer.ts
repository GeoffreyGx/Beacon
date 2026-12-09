// A fake edt-api (timetable) and CAS for tests: answers by URL, counts requests, can expire tokens.
import { json, mockFetch } from './helpers';
import type { Favori, RoomEvent } from '../src/lib/edt-core';

export const API = 'https://edt-api.univ-avignon.fr/api';

export function edtServer() {
  const server = {
    /** Tokens the API accepts. */
    valid: new Set(['tok']),
    favoris: [] as Favori[],
    events: {} as Record<string, RoomEvent[]>,
    /** CAS: the password it accepts (null = CAS down). */
    password: 'pw' as string | null,
    issued: 0,
    calls: [] as string[],
    /** Rooms whose events answer 403 even with a valid token (a restricted room). */
    restricted: new Set<string>(),
    /** No network: every request fails like fetch does offline. */
    offline: false,
  };
  const fetch = mockFetch((url, init) => {
    server.calls.push(url);
    if (server.offline) return Promise.reject(new TypeError('Network request failed'));
    if (url.startsWith('https://cas.univ-avignon.fr')) {
      if (server.password === null) return Promise.reject(new TypeError('Network request failed'));
      if (init.method !== 'POST') return new Response('<input name="execution" value="e1"/>');
      const form = new URLSearchParams(String(init.body));
      return form.get('password') === server.password
        ? new Response(null, { status: 302, headers: { Location: 'https://edt.univ-avignon.fr/login?ticket=ST-1' } })
        : new Response('<form>bad</form>');
    }
    const path = url.slice(API.length);
    if (path === '/auth/login') {
      const token = `tok${++server.issued}`;
      server.valid.add(token);
      return json({ token, user: { uid: 'u', name: 'U' } });
    }
    const token = new Headers(init.headers).get('token') ?? '';
    if (!server.valid.has(token)) return new Response('', { status: 401 });
    if (path === '/users/favoris') return json({ results: server.favoris });
    const room = /^\/events_salle\/(.+)$/.exec(path)?.[1];
    if (room && server.restricted.has(decodeURIComponent(room))) return new Response('', { status: 403 });
    const events = server.events[path];
    return events ? json({ results: events }) : new Response('<title>404 Not Found</title>', { status: 404 });
  });
  return { server, fetch };
}

export const favori = (id: number, defaut = false): Favori => ({
  id,
  name: `Favori ${id}`,
  defaut,
  saPromo: false,
  createdAt: { date: '', timezone: 'Europe/Paris' },
});

export const event = (title: string, start = '2026-11-30T08:00:00+01:00', end = '2026-11-30T10:00:00+01:00'): RoomEvent => ({
  start,
  end,
  title,
  type: 'CM',
  code: null,
  memo: null,
  favori: '',
});
