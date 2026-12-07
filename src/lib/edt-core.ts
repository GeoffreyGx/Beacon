// Platform-independent client for the Université d'Avignon timetable API.
// No react-native imports (edt.ts adds the app's fetch and the mock API).

export const CAS_SERVICE = 'https://edt.univ-avignon.fr/login';
export const CAS_LOGIN_URL = `https://cas.univ-avignon.fr/cas/login?service=${encodeURIComponent(CAS_SERVICE)}`;
export const API_BASE = 'https://edt-api.univ-avignon.fr/api';

// The official app sends the service without "/login" when exchanging the ticket.
const API_SERVICE = 'https://edt.univ-avignon.fr';

/**
 * edt-api rejects tokens (401) unless the request comes from the official
 * origin. Browsers can't set these headers, but iOS and Android requests can.
 */
export const OFFICIAL_ORIGIN_HEADERS = {
  Origin: 'https://edt.univ-avignon.fr',
  Referer: 'https://edt.univ-avignon.fr/',
};

export type LoginResponse = {
  token: string;
  user: { uid: string; name: string };
  [key: string]: unknown;
};

export type Salle = { name: string; code: string; searchString: string };
export type Campus = { letter: string; names: Salle[] };

/** A saved timetable ("favori"). `defaut` marks the one events_perso returns. */
export type Favori = {
  id: number;
  name: string;
  defaut: boolean;
  saPromo: boolean;
  createdAt: { date: string; timezone: string };
};

export type RoomEvent = {
  start: string; // ISO 8601 with offset
  end: string;
  /** Multi-line "Key : value" text, e.g. "Matière : …\nEnseignant : …\nType : TD\n" */
  title: string;
  type: string; // CM, TD, TP, Evaluation, Annulation, or ''
  code: string | null;
  memo: string | null;
  favori: string;
};

/**
 * A timetable as events_perso / events_favori return it: the events and `hashUrl`, the key of its ICS
 * export (`exportAgenda/tdoption/<hashUrl>`, readable without a token, see getIcs). The API issues a new
 * hashUrl on every request, and the older ones keep working.
 */
export type Timetable = { events: RoomEvent[]; hashUrl: string | null };

/** What a hashUrl looks like (hex, `def50200…` in practice): anything else isn't put in a URL. */
const HASH_URL = /^[0-9A-Za-z_-]{16,4096}$/;
export const isHashUrl = (v: unknown): v is string => typeof v === 'string' && HASH_URL.test(v);

const timetable = (data: { results: RoomEvent[]; hashUrl?: unknown }): Timetable => ({
  events: data.results,
  hashUrl: isHashUrl(data.hashUrl) ? data.hashUrl : null,
});

export class UnauthorizedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** The ICS export refused the key or answered something else: ask the API for a new hashUrl. */
export class IcsUnavailableError extends Error {}

/** Pull the CAS service ticket out of a redirect URL, if present. */
export function extractTicket(url: string): string | null {
  if (!url.startsWith(CAS_SERVICE)) return null;
  const match = url.match(/[?&]ticket=([^&#]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function readJson(res: Response, what: string) {
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new UnauthorizedError(`${what}: unauthorized (${res.status})`, res.status);
  if (!res.ok) {
    // Symfony returns an HTML error page; its <title> is enough to diagnose.
    const detail = text.match(/<title>([^<]*)<\/title>/i)?.[1] ?? text.slice(0, 300);
    throw new Error(`${what} failed (${res.status}): ${detail}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${what} returned non-JSON: ${text.slice(0, 300)}`);
  }
}

/**
 * Build a client against `base` (or the base a function returns at each request: the native client follows
 * the development mock setting, see mockApi.ts), adding `extraHeaders` to every request.
 */
export function createEdtClient(apiBase: string | (() => string), extraHeaders: Record<string, string> = {}) {
  const root = typeof apiBase === 'function' ? apiBase : () => apiBase;
  const headers = (more: Record<string, string>) => ({
    Accept: 'application/json, text/plain, */*',
    ...extraHeaders,
    ...more,
  });

  return {
    /** Exchange a one-time CAS ticket for an API token. */
    async exchangeTicket(ticket: string): Promise<LoginResponse> {
      const res = await fetch(`${root()}/auth/login`, {
        method: 'POST',
        // The official client sends the literal token "undefined" before login.
        headers: headers({ 'Content-Type': 'application/json', token: 'undefined' }),
        body: JSON.stringify({ ticket, service: API_SERVICE, version: '' }),
      });
      const data = await readJson(res, 'Ticket exchange');
      if (!data?.token) throw new Error(`No token in login response: ${JSON.stringify(data)}`);
      return data;
    },

    /**
     * Whether the token is still accepted. A 401/403 on one data endpoint
     * (rate limiting, a restricted room…) doesn't mean the session is over, so
     * confirm with a cheap authenticated call before logging the user out.
     * Network/other errors count as "still valid" to avoid spurious logouts.
     */
    async isTokenValid(token: string): Promise<boolean> {
      try {
        const res = await fetch(`${root()}/users/favoris`, { headers: headers({ token }) });
        return res.status !== 401 && res.status !== 403;
      } catch {
        return true;
      }
    },

    /** All rooms, grouped by campus. */
    async getSalles(token: string): Promise<Campus[]> {
      const res = await fetch(`${root()}/salles`, { headers: headers({ token }) });
      return (await readJson(res, 'Salles')).results;
    },

    /** Every event of a room for the whole period the API exposes (≈ a semester). */
    async getRoomEvents(token: string, code: string): Promise<RoomEvent[]> {
      const res = await fetch(`${root()}/events_salle/${encodeURIComponent(code)}`, { headers: headers({ token }) });
      return (await readJson(res, `Events ${code}`)).results;
    },

    /** The user's saved timetables. */
    async getFavoris(token: string): Promise<Favori[]> {
      const res = await fetch(`${root()}/users/favoris`, { headers: headers({ token }) });
      return (await readJson(res, 'Favoris')).results;
    },

    /** Events of one saved timetable (same endpoint the official app uses for its favourites selector). */
    async getFavoriEvents(token: string, favoriId: number): Promise<Timetable> {
      const res = await fetch(`${root()}/events_favori/${favoriId}`, { headers: headers({ token }) });
      return timetable(await readJson(res, `Favori ${favoriId}`));
    },

    /**
     * Events of the user's default timetable for the whole period (≈ a semester), used when they
     * have no favoris. `autre=true` returned nothing in testing, so only the default is available.
     */
    async getPersonalEvents(token: string): Promise<Timetable> {
      const res = await fetch(`${root()}/events_perso?autre=false`, { headers: headers({ token }) });
      return timetable(await readJson(res, 'Personal events'));
    },

    /**
     * ICS export of a timetable (see Timetable), as text. No token: the hash is the key. Throws
     * `IcsUnavailableError` when the export is refused or isn't an iCalendar file (the hash must be replaced).
     */
    async getIcs(hashUrl: string): Promise<string> {
      if (!isHashUrl(hashUrl)) throw new IcsUnavailableError('Invalid export key');
      const res = await fetch(`${root()}/exportAgenda/tdoption/${hashUrl}`, {
        headers: headers({ Accept: 'text/calendar, text/plain, */*' }),
      });
      const text = await res.text();
      if (res.status >= 500) throw new Error(`ICS export failed (${res.status})`);
      if (!res.ok || !/^\uFEFF?BEGIN:VCALENDAR/.test(text))
        throw new IcsUnavailableError(`ICS export unavailable (${res.status})`);
      return text;
    },
  };
}
