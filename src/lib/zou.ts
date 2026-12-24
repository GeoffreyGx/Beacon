// ZOU! (Région Sud) coaches to and from Avignon, from the region's open-data GTFS (datasud.fr): the
// Proximité network (lines 705–924: Carpentras, Cavaillon, Orange, L'Isle-sur-la-Sorgue, Apt, Tarascon…)
// and the coaches of the Express network (line 63 Avignon – Aix). Same model and same cache logic as the
// ORIZO timetable (bus.ts): each feed is downloaded on the device, reduced to the coach trips that call in
// Avignon plus the ones that meet them less than FEEDER_RADIUS_M away (a change at Carpentras, Cavaillon,
// L'Isle-sur-la-Sorgue…: keepZouTrips) and cached as JSON; `withZou` then merges it with ORIZO's timetable,
// so departures, stop pickers and the journey planner (journey.ts) see one network.
//
// - The feeds cover the whole region (≈8 MB zip each) but change rarely: re-downloaded every 14 days, and
//   only once the user needs them (journey planner, stop pickers) or has a cached copy.
// - GTFS stop names have no town ("Gare Routière", "Hôtel de Ville"…): a ZOU! stop is "Name (Commune)", the
//   commune coming from the INSEE code in its ID ("ZOP:00245-8400700" → 84007, Avignon; zouCommunes.ts).
//   A ZOU! stop named like an ORIZO stop less than SAME_STOP_M away is that stop ("Université", "Grand
//   Avignon", "Montaigne", "Gare Centre"…), which is where the two networks connect.
// - No realtime: the ZOU! GTFS-RT feeds cover the whole region (several MB), too heavy to poll every 30 s on
//   a phone. ZOU! departures and journeys use the timetable (shown as such).
import { fetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { distanceM, lineKey, parseFeed, readFeed, type FeedOptions, type Timetable } from './bus';
import { t } from './i18n';
import { createStore } from './store';
import { COMMUNES } from './zouCommunes';

/** ZOU! GTFS feeds (transport.data.gouv.fr lists them), each with the prefix of its IDs in the timetable. */
export const ZOU_FEEDS = [
  { prefix: 'zou-prox:', url: 'https://www.datasud.fr/fr/dataset/datasets/3745/resource/5016/download/' },
  { prefix: 'zou-exp:', url: 'https://www.datasud.fr/fr/dataset/datasets/3743/resource/5153/download/' },
] as const;

/** INSEE code of Avignon: a ZOU! trip is kept when it calls at a stop there. */
export const AVIGNON_INSEE = '84007';
const AVIGNON_CENTRE: [number, number] = [43.9493, 4.8055];
/**
 * A ZOU! trip that doesn't call in Avignon is kept when it calls at a stop of one that does, less than this from
 * Avignon: a change there (Carpentras → L'Isle-sur-la-Sorgue on the 913, then the 915 to Avignon).
 */
export const FEEDER_RADIUS_M = 40_000;
/** A ZOU! stop this close to the ORIZO stop of the same name is that stop. */
export const SAME_STOP_M = 400;
const MAX_AGE_MS = 14 * 24 * 3600_000;
const CACHE_VERSION = 4;
const RETRY_AFTER_MS = 10 * 60_000;

/** ZOU! timetable: the ORIZO model, plus the GTFS name of each stop label ("Université (Avignon)" → "Université"). */
export type ZouTimetable = Timetable & { baseNames: Record<string, string> };

/** INSEE code of the commune of a ZOU! stop, from its ID ("ZOP:00245-8400700" → "84007"), or null. */
export const inseeOf = (stopId: string) => /-(\d{5})\d{2}$/.exec(stopId)?.[1] ?? null;

/** " saint baptiste ": lower-case words without accents, to look for a commune's name as whole words. */
const words = (s: string) =>
  ` ${s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** "Gare Routière" in Carpentras → "Gare Routière (Carpentras)"; unchanged if the name already says the town. */
export function stopLabel(stopId: string, name: string): string {
  const code = inseeOf(stopId);
  if (!code) return name;
  const commune = COMMUNES[code] ?? code;
  return words(name).includes(words(commune)) ? name : `${name} (${commune})`;
}

/**
 * The trips to keep: those calling in Avignon, and those calling at one of their stops (same label) less than
 * FEEDER_RADIUS_M from Avignon, where a change takes the traveller on to Avignon.
 */
export function keepZouTrips(trips: string[][], stop: (id: string) => { name: string; coords?: [number, number] }): boolean[] {
  const toAvignon = trips.map((ids) => ids.some((id) => inseeOf(id) === AVIGNON_INSEE));
  const changes = new Set<string>();
  trips.forEach((ids, i) => {
    if (!toAvignon[i]) return;
    for (const id of ids) {
      const { name, coords } = stop(id);
      if (coords && distanceM(coords, AVIGNON_CENTRE) <= FEEDER_RADIUS_M) changes.add(name);
    }
  });
  return trips.map((ids, i) => toAvignon[i] || ids.some((id) => changes.has(stop(id).name)));
}

/** Bus and coach routes (GTFS route_type 3, extended 200–299 / 700–799); not trains. */
const isCoachRoute = (type: number) => type === 3 || (type >= 200 && type < 300) || (type >= 700 && type < 800);

/** How to read a ZOU! feed: its coach trips to and from Avignon (keepZouTrips), with labelled stops (→ `baseNames`). */
const zouFeed = (prefix: string, baseNames: Record<string, string>): FeedOptions => ({
  network: 'zou',
  idPrefix: prefix,
  line: (get) => (isCoachRoute(Number(get('route_type'))) && get('route_short_name').trim()) || null,
  keepTrips: keepZouTrips,
  stopName: (id, name) => {
    const label = stopLabel(id, name);
    baseNames[label] = name;
    return label;
  },
});

function toZouTimetable(tt: Timetable, baseNames: Record<string, string>): ZouTimetable {
  // Only the stops and lines of the kept trips (the feed covers the whole region).
  const kept = new Set(Object.values(tt.stopNames));
  for (const label of Object.keys(baseNames)) if (!kept.has(label)) delete baseNames[label];
  const lines = new Set(tt.trips.map((trip) => lineKey('zou', trip.line)));
  const lineColors = Object.fromEntries(Object.entries(tt.lineColors).filter(([key]) => lines.has(key)));
  return { ...tt, version: CACHE_VERSION, lineColors, baseNames };
}

export function parseZouFeed(zip: Uint8Array, prefix: string): ZouTimetable {
  const baseNames: Record<string, string> = {};
  return toZouTimetable(parseFeed(zip, zouFeed(prefix, baseNames)), baseNames);
}

/** `parseZouFeed` without blocking the app (see `readFeed`). */
async function readZouFeed(zip: Uint8Array, prefix: string): Promise<ZouTimetable> {
  const baseNames: Record<string, string> = {};
  return toZouTimetable(await readFeed(zip, zouFeed(prefix, baseNames)), baseNames);
}

/** Several ZOU! feeds in one timetable (their IDs are prefixed, so nothing clashes). */
export function mergeZouFeeds(feeds: ZouTimetable[]): ZouTimetable {
  const out: ZouTimetable = {
    version: CACHE_VERSION,
    fetchedAt: Date.now(),
    lineColors: {},
    stopNames: {},
    stopCoords: {},
    trips: [],
    calendar: {},
    added: {},
    removed: {},
    baseNames: {},
  };
  for (const f of feeds) {
    Object.assign(out.lineColors, f.lineColors);
    Object.assign(out.stopNames, f.stopNames);
    Object.assign(out.calendar, f.calendar);
    Object.assign(out.added, f.added);
    Object.assign(out.removed, f.removed);
    Object.assign(out.baseNames, f.baseNames);
    for (const [name, c] of Object.entries(f.stopCoords)) out.stopCoords[name] ??= c;
    out.trips.push(...f.trips);
  }
  return out;
}

// ---------- merge with ORIZO ----------

const merged = new WeakMap<Timetable, WeakMap<ZouTimetable, Timetable>>();

/**
 * The ORIZO timetable with the ZOU! coaches added (same object when there is no ZOU! timetable). ZOU! stops next to
 * the ORIZO stop of the same name take its name, so both networks meet there; a ZOU! stop elsewhere with an ORIZO
 * stop's name gets its commune added, so they stay two stops. Keeps ORIZO's version and date.
 */
export function withZou(orizo: Timetable, zou: ZouTimetable | null): Timetable {
  if (!zou) return orizo;
  let byZou = merged.get(orizo);
  if (!byZou) merged.set(orizo, (byZou = new WeakMap()));
  const cached = byZou.get(zou);
  if (cached) return cached;

  const rename = new Map<string, string>();
  for (const [label, base] of Object.entries(zou.baseNames)) {
    const mine = zou.stopCoords[label];
    const theirs = orizo.stopCoords[base];
    if (mine && theirs && distanceM(mine, theirs) < SAME_STOP_M) rename.set(label, base);
  }
  for (const [id, label] of Object.entries(zou.stopNames)) {
    if (rename.has(label) || !orizo.stopCoords[label]) continue;
    const code = inseeOf(id);
    rename.set(label, `${label} (${(code && COMMUNES[code]) ?? code ?? 'ZOU!'})`);
  }
  const stopNames = { ...orizo.stopNames };
  for (const [id, label] of Object.entries(zou.stopNames)) stopNames[id] = rename.get(label) ?? label;
  const stopCoords = { ...orizo.stopCoords };
  for (const [label, c] of Object.entries(zou.stopCoords)) stopCoords[rename.get(label) ?? label] ??= c;

  const coachStops = new Set(Object.keys(stopCoords).filter((name) => !orizo.stopCoords[name]));

  const out: Timetable = {
    ...orizo,
    coachStops,
    lineColors: { ...orizo.lineColors, ...zou.lineColors },
    stopNames,
    stopCoords,
    trips: [...orizo.trips, ...zou.trips],
    calendar: { ...orizo.calendar, ...zou.calendar },
    added: { ...orizo.added, ...zou.added },
    removed: { ...orizo.removed, ...zou.removed },
  };
  byZou.set(zou, out);
  return out;
}

// ---------- download + cache ----------

const cacheFile = () => new File(Paths.document, 'zou-timetable.json');
/** The ZOU! timetable once read from the cache or downloaded: screens showing buses follow it. */
const store = createStore<{ timetable: ZouTimetable | null }>({ timetable: null });
let cacheRead: Promise<void> | null = null;
let downloading: Promise<ZouTimetable> | null = null;
let lastFailure: { at: number; error: unknown } | null = null;

/** The ZOU! timetable if it is loaded (`loadZouTimetable`), updated when a new one arrives. */
export const useLoadedZou = () => store.use().timetable;

async function readCache() {
  try {
    const file = cacheFile();
    if (!file.exists) return;
    const tt = JSON.parse(await file.text()) as ZouTimetable;
    if (tt.version === CACHE_VERSION) store.set({ timetable: tt });
  } catch {
    // corrupted cache: download again
  }
}

async function download(): Promise<ZouTimetable> {
  const feeds: ZouTimetable[] = [];
  // One after the other: each zip is ≈8 MB, and only one is held in memory at a time.
  for (const { prefix, url } of ZOU_FEEDS) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(t('err.busHttp', { status: res.status }));
    feeds.push(await readZouFeed(await res.bytes(), prefix));
  }
  const tt = mergeZouFeeds(feeds);
  await cacheFile().write(JSON.stringify(tt));
  return tt;
}

/** One download at a time, shared by every caller. */
const startDownload = () =>
  (downloading ??= download()
    .then((timetable) => {
      lastFailure = null;
      store.set({ timetable });
      return timetable;
    })
    .catch((error) => {
      lastFailure = { at: Date.now(), error };
      throw error;
    })
    .finally(() => {
      downloading = null;
    }));

/**
 * Cached ZOU! timetable. Older than MAX_AGE_MS, it is still returned at once and renewed in the background
 * (`useLoadedZou` then gives the new one). Without a cached copy it is downloaded only when `fetchIfMissing` (the user
 * needs ZOU!: journey planner, stop picker, Bus widget); otherwise resolves to null. A failed download (≈16 MB) isn't
 * tried again for RETRY_AFTER_MS, unless the user asks (`retry`): it rejects with the last error meanwhile.
 */
export async function loadZouTimetable({
  fetchIfMissing = false,
  retry = false,
}: { fetchIfMissing?: boolean; retry?: boolean } = {}): Promise<ZouTimetable | null> {
  await (cacheRead ??= readCache());
  const { timetable } = store.get();
  const waiting = !retry && !!lastFailure && Date.now() - lastFailure.at < RETRY_AFTER_MS;
  if (timetable) {
    if (Date.now() - timetable.fetchedAt > MAX_AGE_MS && !waiting) startDownload().catch(() => {});
    return timetable;
  }
  if (!fetchIfMissing) return null;
  if (waiting && !downloading) throw lastFailure!.error;
  return startDownload();
}
