// Student card from the university's mobile app backend (backend-mobile.univ-avignon.fr),
// which renders the card and its barcode as images:
//   1. CAS ticket for the `/casauth` service (headless with the saved credentials, or caught
//      from the login WebView: components/CardLogin.tsx)
//   2. GET /casauth?ticket=… → validates the ticket and sets a `jwt` cookie (6 h)
//   3. POST /api/card with `x-jwt: <jwt>` → { error: 0, card, barCode, hasPatch } (base64 images)
// Cookies are handled by hand (credentials: 'omit'), like casLogin.ts.
import { fetch } from 'expo/fetch';
import { casTicket } from './casLogin';
import type { Credentials } from './credentials';
import { absorbCookies } from './http';
import { apiUrl } from './mockApi';

const HOST = 'backend-mobile.univ-avignon.fr';
const BACKEND = `https://${HOST}`;
export const MOBILE_SERVICE = `${BACKEND}/casauth`;
export const MOBILE_CAS_LOGIN_URL = `https://cas.univ-avignon.fr/cas/login?service=${encodeURIComponent(MOBILE_SERVICE)}`;
const UA = 'Mozilla/5.0 (Beacon timetable client)';
const TIMEOUT_MS = 20_000;

/** Raw response of POST /api/card. */
type CardResponse = { error?: unknown; card?: unknown; barCode?: unknown; hasPatch?: unknown };

export type MobileCard = {
  /** Image bytes of the rendered card. */
  card: Uint8Array;
  /** Image bytes of the barcode. */
  barcode: Uint8Array;
  hasPatch: boolean;
};

/** The ticket from a navigation to the `/casauth` service, or null for any other URL. */
export function extractMobileTicket(url: string): string | null {
  if (!url.startsWith(`${MOBILE_SERVICE}?`)) return null;
  try {
    return new URL(url).searchParams.get('ticket');
  } catch {
    return null;
  }
}

async function request(url: string, init: RequestInit, step: string) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(apiUrl(url), {
      ...init,
      headers: { 'User-Agent': UA, ...(init.headers as Record<string, string>) },
      credentials: 'omit',
      redirect: 'manual',
      signal: ctrl.signal,
    });
    return { res, body: await res.text() };
  } catch (e) {
    throw new Error(ctrl.signal.aborted ? `${step}: timeout` : `${step}: ${e instanceof Error ? e.message : e}`);
  } finally {
    clearTimeout(timer);
  }
}

/** JPEG, PNG, GIF or WebP signature. */
function isImage(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true; // JPEG
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true; // PNG
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return true; // GIF
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
}

/** Bytes of a base64 image (optionally a `data:` URI); throws if it isn't one. */
function imageBytes(value: unknown, field: string): Uint8Array {
  if (typeof value !== 'string' || !value) throw new Error(`card: no ${field}`);
  const b64 = value.replace(/^data:[^,]*,/, '').replace(/\s/g, '');
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    throw new Error(`card: ${field} is not base64`);
  }
  if (!isImage(bytes)) throw new Error(`card: ${field} is not an image`);
  return bytes;
}

/** Redeems a CAS ticket for the `/casauth` service and fetches the card images. */
export async function fetchMobileCardWithTicket(ticket: string): Promise<MobileCard> {
  const auth = await request(`${MOBILE_SERVICE}?ticket=${encodeURIComponent(ticket)}`, {}, 'casauth');
  const jwt = absorbCookies({}, auth.res).jwt;
  if (!jwt) throw new Error(`casauth: not signed in (HTTP ${auth.res.status})`);

  const res = await request(
    `${BACKEND}/api/card`,
    // Same request as the official app: the JWT header only, no cookies.
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-jwt': jwt } },
    'card',
  );
  if (!res.res.ok) throw new Error(`card: HTTP ${res.res.status}`);
  let data: CardResponse;
  try {
    data = JSON.parse(res.body) as CardResponse;
  } catch {
    throw new Error('card: unexpected response');
  }
  if (data?.error !== 0) throw new Error(`card: error ${String(data?.error)}`);
  return {
    card: imageBytes(data.card, 'card'),
    barcode: imageBytes(data.barCode, 'barCode'),
    hasPatch: data.hasPatch === true,
  };
}

/** The card images for these credentials. Throws InvalidCredentialsError (from casTicket) if CAS rejects them. */
export async function fetchMobileCard(creds: Credentials): Promise<MobileCard> {
  const ticket = await casTicket(MOBILE_SERVICE, creds.username, creds.password);
  return fetchMobileCardWithTicket(ticket);
}
