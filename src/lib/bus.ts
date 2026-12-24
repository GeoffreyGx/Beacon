// Bus and tram timetable (Centre-ville ↔ Agroparc campuses and the user's home
// stop), from the ORIZO open-data GTFS. Only the regular urban lines are kept:
// numbered lines (1–2 digits), "C" lines and the tram (T1); school services
// (A4, V4, S1…) and the 900s are left out.
//
// The feed is only valid a few weeks ahead, so it is downloaded on the device
// (≈2.4 MB zip), reduced to the kept lines' trips and cached as JSON.
// Stops are matched by name (a name groups the platforms of both directions)
// and lines by short name, so a new feed with renumbered IDs keeps working.
// Tram stops share their names with the bus stops there ("Gare Centre", "St Roch"…).
// "St Lazare" and "Université" are two stops ~150 m apart served by different
// lines: the user picks one, and a ride between them doesn't count (samePlace).
// The ZOU! regional coaches (zou.ts) are read by the same parser (parseFeed) into the same model and merged
// with this timetable: their trips carry `network: 'zou'` (absent = ORIZO).
import { fetch } from 'expo/fetch';
import { File, Paths } from 'expo-file-system';
import { strFromU8, Unzip, UnzipInflate } from 'fflate';
import type { RealtimeFeed } from './gtfsRt';
import { addDays, parisParts, weekday } from './time';
import { t } from './i18n';

const GTFS_URL = 'https://api.maas-fr.cityway.fr/dataflow/offre-tc/download?provider=ORIZO&dataFormat=GTFS&dataProfil=OPENDATA';

/** Kept lines: tram "T1" and regular urban lines "04", "22", "C3"… (not "A4", "907"). */
export const isKeptLine = (shortName: string) => /^(\d{1,2}|[CT]\d+)$/i.test(shortName);

/** Transport network of a trip: ORIZO (Grand Avignon buses and tram) or ZOU! (Région Sud coaches, zou.ts). */
export type Network = 'orizo' | 'zou';

/** Key of a line in `Timetable.lineColors`: ZOU! lines are prefixed, their numbers could clash with ORIZO's. */
export const lineKey = (network: Network | undefined, line: string) => (network === 'zou' ? `ZOU ${line}` : line);
/** Line as shown in lists: "C3", "ZOU! 905". */
export const lineLabel = (network: Network | undefined, line: string) => (network === 'zou' ? `ZOU! ${line}` : line);

/** "T1" < "C2" < "C3" < "04" < "22" < "ZOU! 905": tram, then C lines, then by number, ZOU! coaches last. */
export const compareLines = (a: string, b: string) => {
  const rank = (l: string) => (/^ZOU/i.test(l) ? 3 : /^T/i.test(l) ? 0 : /^C/i.test(l) ? 1 : 2);
  return rank(a) - rank(b) || a.localeCompare(b, 'fr', { numeric: true });
};

/** Centre-ville campus stops (the user picks one). */
export const CENTRE_STOPS = ['St Lazare', 'Université'] as const;
export type CentreStop = (typeof CENTRE_STOPS)[number];
/** Agroparc campus stops (the user picks one). */
export const CAMPUS_STOPS = ['Grand Avignon', 'Montaigne', 'Agrosciences'] as const;
export type CampusStop = (typeof CAMPUS_STOPS)[number];
/**
 * Agroparc stop used when changing campus. Agrosciences is only served by line 04, which doesn't
 * go to Centre-ville: from there, campus changes go through Grand Avignon (C3) instead.
 */
export const campusChangeStop = (campusStop: CampusStop): CampusStop =>
  campusStop === 'Agrosciences' ? 'Grand Avignon' : campusStop;
/** Name stored before St Lazare and Université were split (old prefs). */
export const LEGACY_CENTRE_STOP = 'St Lazare / Université';

const isCentre = (name: string) => (CENTRE_STOPS as readonly string[]).includes(name);
/** Same stop, or St Lazare / Université (one place): no trip between them. */
export const samePlace = (a: string, b: string) => a === b || (isCentre(a) && isCentre(b));

/** Re-download the timetable after this long (the feed is published every few days). */
const MAX_AGE_MS = 3 * 24 * 3600_000;
const CACHE_VERSION = 7;
const NO_PICKUP = 1;
const NO_DROP_OFF = 2;
/** A realtime feed that matches none of the cached trips means a new timetable was published (new trip IDs):
 * re-download it, at most this often (the realtime feed can briefly lag behind a new timetable too). */
const MISMATCH_MAX_AGE_MS = 6 * 3600_000;
/** Below this many trips the realtime feed is too small to tell (e.g. late at night). */
const MISMATCH_MIN_TRIPS = 20;

/** [stop_id, seconds since the start of the service day (may exceed 24 h)], in stop order. */
export type StopTime = [string, number];
/**
 * `limited`: limited-stop service (the C3 "DIRECT" trips). `headsign`: destination, readable ("Porte de l'Oulle").
 * `network`: absent for ORIZO (cached timetables from before ZOU! have none). `noPickup` / `noDropOff`: indices in
 * `stops` where riders can't get on / off (GTFS pickup_type / drop_off_type 1): a coach leaving Avignon only takes
 * riders on at the town's stops, so it can't carry them from the coach station to the university.
 */
export type BusTrip = {
  id: string;
  line: string;
  service: string;
  limited: boolean;
  headsign: string;
  stops: StopTime[];
  network?: Network;
  noPickup?: number[];
  noDropOff?: number[];
};

/** Riders can get on / off this trip at its `k`-th stop. */
export const canBoard = (trip: BusTrip, k: number) => !trip.noPickup?.includes(k);
export const canAlight = (trip: BusTrip, k: number) => !trip.noDropOff?.includes(k);

export type Timetable = {
  version: number;
  fetchedAt: number;
  /** By `lineKey`. */
  lineColors: Record<string, { bg: string; text: string }>;
  /** stop_id → stop name, for the stops served by these lines. */
  stopNames: Record<string, string>;
  /** Stop name → [latitude, longitude] (centre of its platforms). */
  stopCoords: Record<string, [number, number]>;
  trips: BusTrip[];
  /** service_id → weekdays (Mon..Sun) and validity range (YYYY-MM-DD). */
  calendar: Record<string, { days: boolean[]; start: string; end: string }>;
  /** service_id → dates added / removed (calendar_dates). */
  added: Record<string, string[]>;
  removed: Record<string, string[]>;
  /** Names of the stops only ZOU! coaches serve (merged timetables only, see `withZou`). */
  coachStops?: Set<string>;
};

/**
 * "Nearest stop": a stop with only coaches (a few a day) counts as this much further, so it never wins over the
 * city bus stop next to it (the two feeds don't always spell a stop the same way: "Schuman", "Schumann (Avignon)").
 */
const COACH_STOP_HANDICAP_M = 300;
const rank = (tt: Timetable, name: string, distance: number) => distance + (tt.coachStops?.has(name) ? COACH_STOP_HANDICAP_M : 0);

// ---------- GTFS parsing ----------

/** Minimal CSV line parser (quoted fields, "" escapes). */
function splitCsv(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Bytes of a file read between two pauses (see `parseSteps`). */
const READ_BYTES = 128 * 1024;
const NEWLINE = 10;

/** Calls `row(get)` for each data line; `get(column)` reads a field of the current line. Yields between slices. */
function* eachRow(
  file: Uint8Array | undefined,
  row: (get: (col: string) => string, firstField: string) => void,
): Generator<void, void> {
  if (!file) return;
  let index: Map<string, number> | null = null;
  let line = '';
  let fields: string[] | null = null;
  const get = (col: string) => {
    fields ??= splitCsv(line);
    return fields[index!.get(col) ?? -1] ?? '';
  };
  for (let pos = 0; pos < file.length;) {
    // Whole lines only: a newline byte is never part of another UTF-8 character.
    const newline = file.indexOf(NEWLINE, Math.min(pos + READ_BYTES, file.length));
    const end = newline < 0 ? file.length : newline + 1;
    const text = strFromU8(file.subarray(pos, end));
    pos = end;
    for (let at = 0; at < text.length;) {
      const eol = text.indexOf('\n', at);
      const stop = eol < 0 ? text.length : eol;
      line = text.slice(at, stop > at && text[stop - 1] === '\r' ? stop - 1 : stop);
      at = stop + 1;
      if (!index) {
        index = new Map(splitCsv(line.replace(/^\uFEFF/, '')).map((h, i) => [h.trim(), i]));
        continue;
      }
      if (!line) continue;
      fields = null;
      const first = line.slice(0, line.indexOf(','));
      row(get, first.includes('"') ? first.replace(/"/g, '') : first);
    }
    yield;
  }
}

/** Words kept as written in headsigns. */
const KEEP_UPPER = new Set(['P+R', 'TGV', 'LEP', 'DB', 'CCI', 'IUT', 'CERI']);
const LOWER_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'par', 'et', 'sur', 'en', 'aux', 'au']);

/** "PORTE DE L'OULLE" → "Porte de l'Oulle", "DIRECT P+R AGROPARC" → "P+R Agroparc" (DIRECT is shown as a label). */
export function formatHeadsign(raw: string): string {
  const words = raw
    .replace(/^\s*DIRECT\s+/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words
    .map((w, i) => {
      if (KEEP_UPPER.has(w.toUpperCase())) return w.toUpperCase();
      const lower = w.toLowerCase();
      if (i > 0 && LOWER_WORDS.has(lower)) return lower;
      // Capitalise after word starts, hyphens, dots and apostrophes ("saint-lazare", "a.frank", "buld'air"),
      // except an elided article ("l'oulle" → "l'Oulle").
      return lower.replace(/(^|[-.'’])(\p{L})/gu, (m, sep: string, ch: string, off: number) =>
        off === 0 && i > 0 && /^[ld]['’]/.test(lower) ? m : sep + ch.toUpperCase(),
      );
    })
    .join(' ');
}

const gtfsDate = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const gtfsTime = (s: string) => {
  const [h, m, sec] = s.split(':').map(Number);
  return h * 3600 + m * 60 + (sec || 0);
};

/** How to read one GTFS feed (ORIZO: `parseGtfs`, ZOU!: zou.ts). */
export type FeedOptions = {
  /** Set on every trip (omitted for ORIZO). */
  network?: Network;
  /** Line name of a routes.txt row, or null to leave the route out. */
  line: (get: (col: string) => string) => string | null;
  /** Prepended to stop, trip and service IDs, so several feeds can share one timetable. */
  idPrefix?: string;
  /**
   * Which trips to keep, given every trip's stop IDs in order (as in the feed) and a stop lookup (name as given by
   * `stopName`, coordinates); default: every trip of the kept lines.
   */
  keepTrips?: (trips: string[][], stop: (id: string) => { name: string; coords?: [number, number] }) => boolean[];
  /** Name of a stop (as in the feed: ID, stop_name); default: stop_name. Stops are matched by this name. */
  stopName?: (id: string, name: string) => string;
};

/** ORIZO: tram, numbered and C lines (see isKeptLine). */
const ORIZO_FEED: FeedOptions = {
  line: (get) => {
    const short = get('route_short_name').trim();
    return isKeptLine(short) ? short : null;
  },
};
export const parseGtfs = (zip: Uint8Array): Timetable => parseFeed(zip, ORIZO_FEED);

export function parseFeed(zip: Uint8Array, options: FeedOptions): Timetable {
  const steps = parseSteps(zip, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Work this long at most, then let the app draw and answer touches. */
const WORK_MS = 12;

/** `parseFeed` for a downloaded feed: the same result, in short slices, as the files are big (≈9 MB of stop times). */
export async function readFeed(zip: Uint8Array, options: FeedOptions): Promise<Timetable> {
  const steps = parseSteps(zip, options);
  let pauseAt = Date.now() + WORK_MS;
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (Date.now() < pauseAt) continue;
    await new Promise((resolve) => setTimeout(resolve, 0));
    pauseAt = Date.now() + WORK_MS;
  }
}

/** Compressed bytes given to the decoder between two pauses. */
const UNZIP_BYTES = 32 * 1024;

/** The files of a zip whose name matches, decompressed bit by bit. */
function* unzipSteps(zip: Uint8Array, wanted: RegExp): Generator<void, Record<string, Uint8Array>> {
  const parts: Record<string, Uint8Array[]> = {};
  const unzip = new Unzip((file) => {
    if (!wanted.test(file.name)) return; // never started: skipped
    const chunks: Uint8Array[] = (parts[file.name] = []);
    file.ondata = (error, chunk) => {
      if (error) throw error;
      chunks.push(chunk);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let pos = 0; pos < zip.length; pos += UNZIP_BYTES) {
    unzip.push(zip.subarray(pos, pos + UNZIP_BYTES), pos + UNZIP_BYTES >= zip.length);
    yield;
  }
  const files: Record<string, Uint8Array> = {};
  for (const [name, chunks] of Object.entries(parts)) {
    const file = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
    let at = 0;
    for (const chunk of chunks) {
      file.set(chunk, at);
      at += chunk.length;
    }
    delete parts[name];
    files[name] = file;
  }
  return files;
}

/** Reads a GTFS zip, yielding every few milliseconds of work: `parseFeed` runs it in one go, `readFeed` with pauses. */
function* parseSteps(zip: Uint8Array, options: FeedOptions): Generator<void, Timetable> {
  const { network, idPrefix = '', keepTrips, stopName } = options;
  const files = yield* unzipSteps(zip, /^(routes|stops|trips|stop_times|calendar|calendar_dates)\.txt$/);

  const routes = new Map<string, string>(); // route_id → line name
  const lineColors: Timetable['lineColors'] = {};
  yield* eachRow(files['routes.txt'], (get) => {
    const short = options.line(get);
    if (!short) return;
    routes.set(get('route_id'), short);
    const color = get('route_color');
    const textColor = get('route_text_color');
    lineColors[lineKey(network, short)] = { bg: color ? `#${color}` : '#2563eb', text: textColor ? `#${textColor}` : '#ffffff' };
  });

  const allStopNames = new Map<string, string>();
  const allStopCoords = new Map<string, [number, number]>();
  yield* eachRow(files['stops.txt'], (get) => {
    const id = get('stop_id');
    const name = get('stop_name').trim();
    allStopNames.set(id, stopName ? stopName(id, name) : name);
    const lat = Number(get('stop_lat'));
    const lon = Number(get('stop_lon'));
    if (lat && lon) allStopCoords.set(get('stop_id'), [lat, lon]);
  });

  const trips = new Map<
    string,
    {
      line: string;
      service: string;
      limited: boolean;
      headsign: string;
      stops: StopTime[];
      seqs: number[];
      /** Per stop time: NO_PICKUP | NO_DROP_OFF. */
      rules: number[];
    }
  >();
  const headsigns = new Map<string, string>(); // thousands of trips, a few dozen headsigns
  yield* eachRow(files['trips.txt'], (get) => {
    const line = routes.get(get('route_id'));
    // Limited-stop trips are announced by their headsign ("DIRECT SAINT-LAZARE").
    if (!line) return;
    const raw = get('trip_headsign');
    const limited = /^\s*DIRECT\b/i.test(raw);
    let headsign = headsigns.get(raw);
    if (headsign === undefined) headsigns.set(raw, (headsign = formatHeadsign(raw)));
    trips.set(get('trip_id'), { line, service: get('service_id'), limited, headsign, stops: [], seqs: [], rules: [] });
  });

  // stop_times.txt is the big one (~6 MB): only split lines of relevant trips (trip_id comes first, as in GTFS).
  yield* eachRow(files['stop_times.txt'], (get, tripId) => {
    const trip = trips.get(tripId);
    if (!trip) return;
    // Flexible (on-demand) stops have a time window instead of a time: not usable here.
    const time = get('departure_time') || get('arrival_time');
    if (!time) return;
    trip.stops.push([get('stop_id'), gtfsTime(time)]);
    trip.seqs.push(Number(get('stop_sequence')));
    // 1 = not allowed (2 / 3 = on request: allowed).
    trip.rules.push((get('pickup_type') === '1' ? NO_PICKUP : 0) | (get('drop_off_type') === '1' ? NO_DROP_OFF : 0));
  });

  const candidates = [...trips]
    .filter(([, trip]) => trip.stops.length >= 2)
    .map(([id, trip]) => {
      const order = trip.seqs.map((_, i) => i).sort((a, b) => trip.seqs[a] - trip.seqs[b]);
      return { id, trip, raw: order.map((i) => trip.stops[i]), rules: order.map((i) => trip.rules[i]) };
    });
  yield;
  const keep = keepTrips?.(
    candidates.map(({ raw }) => raw.map(([stopId]) => stopId)),
    (stopId) => ({ name: allStopNames.get(stopId) ?? stopId, coords: allStopCoords.get(stopId) }),
  );

  yield;

  const stopNames: Timetable['stopNames'] = {};
  const kept: BusTrip[] = [];
  for (const [i, { id, trip, raw, rules }] of candidates.entries()) {
    if (keep && !keep[i]) continue;
    for (const [stopId] of raw) stopNames[idPrefix + stopId] = allStopNames.get(stopId) ?? stopId;
    const stops: StopTime[] = raw.map(([stopId, time]) => [idPrefix + stopId, time]);
    // No headsign: the terminus.
    const headsign = trip.headsign || (allStopNames.get(raw[raw.length - 1][0]) ?? '');
    // Nobody gets on at the terminus or off at the first stop anyway: only the other rules are kept.
    const noPickup = rules.flatMap((r, k) => (r & NO_PICKUP && k < rules.length - 1 ? [k] : []));
    const noDropOff = rules.flatMap((r, k) => (r & NO_DROP_OFF && k > 0 ? [k] : []));
    kept.push({
      id: idPrefix + id,
      line: trip.line,
      service: idPrefix + trip.service,
      limited: trip.limited,
      headsign,
      stops,
      ...(network && network !== 'orizo' && { network }),
      ...(noPickup.length > 0 && { noPickup }),
      ...(noDropOff.length > 0 && { noDropOff }),
    });
  }

  yield;

  // Centre of each stop's platforms.
  const sums: Record<string, [number, number, number]> = {};
  for (const [id, name] of Object.entries(stopNames)) {
    const c = allStopCoords.get(id.slice(idPrefix.length));
    if (!c) continue;
    const acc = (sums[name] ??= [0, 0, 0]);
    acc[0] += c[0];
    acc[1] += c[1];
    acc[2]++;
  }
  const stopCoords: Timetable['stopCoords'] = {};
  for (const [name, [lat, lon, n]] of Object.entries(sums)) stopCoords[name] = [lat / n, lon / n];

  const services = new Set(kept.map((t) => t.service));
  const calendar: Timetable['calendar'] = {};
  yield* eachRow(files['calendar.txt'], (get) => {
    const id = idPrefix + get('service_id');
    if (!services.has(id)) return;
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => get(d) === '1');
    calendar[id] = { days, start: gtfsDate(get('start_date')), end: gtfsDate(get('end_date')) };
  });
  const added: Timetable['added'] = {};
  const removed: Timetable['removed'] = {};
  yield* eachRow(files['calendar_dates.txt'], (get) => {
    const id = idPrefix + get('service_id');
    if (!services.has(id)) return;
    const target = get('exception_type') === '1' ? added : removed;
    (target[id] ??= []).push(gtfsDate(get('date')));
  });

  if (!kept.length) throw new Error(t('err.busNoTrips'));
  return {
    version: CACHE_VERSION,
    fetchedAt: Date.now(),
    lineColors,
    stopNames,
    stopCoords,
    trips: kept,
    calendar,
    added,
    removed,
  };
}

// ---------- download + cache ----------

const cacheFile = () => new File(Paths.document, 'bus-timetable.json');
let memory: Timetable | null = null;
let loading: Promise<Timetable> | null = null;
/** With a (stale) copy to show, don't retry a failed download (≈2.4 MB) on every mount: wait this long. */
const RETRY_AFTER_MS = 10 * 60_000;
let lastFailure = 0;

async function download(): Promise<Timetable> {
  const res = await fetch(GTFS_URL);
  if (!res.ok) throw new Error(t('err.busHttp', { status: res.status }));
  const tt = await readFeed(await res.bytes(), ORIZO_FEED);
  await cacheFile().write(JSON.stringify(tt));
  return tt;
}

/**
 * True when `rt` was built for another timetable than `tt`: a sizeable feed whose trip IDs are all unknown.
 * The operator renews trip IDs with each new timetable, so a cached timetable from before that never
 * matches the realtime feed and every departure falls back to its scheduled time.
 */
export function realtimeMismatch(tt: Timetable, rt: RealtimeFeed | null): boolean {
  if (!rt || rt.trips.size < MISMATCH_MIN_TRIPS) return false;
  return !tt.trips.some((trip) => rt.trips.has(trip.id));
}

/**
 * Cached timetable, re-downloaded when older than MAX_AGE_MS (falls back to the stale copy offline).
 * `outdated`: the caller knows the cache is out of date (see `realtimeMismatch`): re-download it unless it is
 * younger than MISMATCH_MAX_AGE_MS.
 */
export function loadTimetable({ outdated = false }: { outdated?: boolean } = {}): Promise<Timetable> {
  loading ??= (async () => {
    if (!memory) {
      try {
        const file = cacheFile();
        if (file.exists) {
          const tt = JSON.parse(await file.text()) as Timetable;
          if (tt.version === CACHE_VERSION) memory = tt;
        }
      } catch {
        // corrupted cache: download again
      }
    }
    const age = memory ? Date.now() - memory.fetchedAt : 0;
    const stale = age > MAX_AGE_MS || (outdated && age > MISMATCH_MAX_AGE_MS);
    if (!memory || (stale && Date.now() - lastFailure > RETRY_AFTER_MS)) {
      try {
        memory = await download();
      } catch (e) {
        lastFailure = Date.now();
        if (!memory) throw e;
      }
    }
    return memory;
  })().finally(() => {
    loading = null;
  });
  return loading;
}

// ---------- departures ----------

/** Whether `service` runs on `day` (YYYY-MM-DD). */
export function serviceRuns(tt: Timetable, service: string, day: string) {
  if (tt.removed[service]?.includes(day)) return false;
  if (tt.added[service]?.includes(day)) return true;
  const c = tt.calendar[service];
  return !!c && c.start <= day && day <= c.end && c.days[(weekday(day) + 6) % 7];
}

/** GTFS service-day origin: noon (Paris) minus 12 h, so DST days work. */
/** The services running on `day`, computed once per timetable and day. */
const servicesCache = new WeakMap<Timetable, Map<string, Set<string>>>();
export function servicesOn(tt: Timetable, day: string): Set<string> {
  let byDay = servicesCache.get(tt);
  if (!byDay) servicesCache.set(tt, (byDay = new Map()));
  let services = byDay.get(day);
  if (!services) {
    const all = new Set([...Object.keys(tt.calendar), ...Object.keys(tt.added)]);
    byDay.set(day, (services = new Set([...all].filter((service) => serviceRuns(tt, service, day)))));
  }
  return services;
}

/** Stop name → the trips calling there, computed once per timetable (≈8,000 trips). */
const tripsAtCache = new WeakMap<Timetable, Map<string, BusTrip[]>>();
function tripsAt(tt: Timetable, name: string): BusTrip[] {
  let byStop = tripsAtCache.get(tt);
  if (!byStop) {
    byStop = new Map();
    for (const trip of tt.trips)
      for (const [id] of trip.stops) {
        const at = tt.stopNames[id];
        const trips = byStop.get(at);
        if (!trips) byStop.set(at, [trip]);
        else if (trips[trips.length - 1] !== trip) trips.push(trip);
      }
    tripsAtCache.set(tt, byStop);
  }
  return byStop.get(name) ?? [];
}

export function serviceDayStart(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const utcNoon = Date.UTC(y, m - 1, d, 12);
  const offsetMin = parisParts(new Date(utcNoon)).minutes - 12 * 60; // Paris is ahead of UTC by this
  return utcNoon - offsetMin * 60_000 - 12 * 3600_000;
}

export type Departure = {
  tripId: string;
  line: string;
  /** Scheduled / expected departure and expected arrival, in ms. */
  scheduled: number;
  expected: number;
  arrival: number;
  realtime: boolean;
  canceled: boolean;
  /** Limited-stop service ("DIRECT"). */
  limited: boolean;
  /** Where the bus goes ("Porte de l'Oulle"). */
  headsign: string;
  /** Absent for ORIZO. ZOU! departures are always scheduled times (no realtime, see zou.ts). */
  network?: Network;
};

/** Colours of a departure's line badge, if the timetable has them. */
export const lineColor = (tt: Timetable, d: { network?: Network; line: string }) => tt.lineColors[lineKey(d.network, d.line)];

/** Stop names served by the kept lines (bus, tram, ZOU! coaches), sorted, with the lines serving each ("ZOU! 905"). */
export function busStops(tt: Timetable): { name: string; lines: string[] }[] {
  const lines = new Map<string, Set<string>>();
  for (const trip of tt.trips)
    for (const [id] of trip.stops) {
      const name = tt.stopNames[id];
      if (!lines.has(name)) lines.set(name, new Set());
      lines.get(name)!.add(lineLabel(trip.network, trip.line));
    }
  return [...lines]
    .map(([name, l]) => ({ name, lines: [...l].sort(compareLines) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** Distance in metres between two [lat, lon] points (haversine). */
export function distanceM([lat1, lon1]: [number, number], [lat2, lon2]: [number, number]) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}

/** The stop of `names` nearest to `here` (names without coordinates are ignored), or null. */
export function nearestStop(tt: Timetable, names: string[], here: [number, number]): { name: string; distance: number } | null {
  let best: { name: string; distance: number } | null = null;
  for (const name of names) {
    const c = tt.stopCoords[name];
    if (!c) continue;
    const distance = distanceM(here, c);
    if (!best || rank(tt, name, distance) < rank(tt, best.name, best.distance)) best = { name, distance };
  }
  return best;
}

// Stop → index in `targets` of the first target a trip from it reaches (per timetable and target list).
const servingCache = new WeakMap<Timetable, Map<string, Map<string, number>>>();
function servedTargets(tt: Timetable, targets: string[]): Map<string, number> {
  const key = targets.join('\n');
  let byKey = servingCache.get(tt);
  if (!byKey) servingCache.set(tt, (byKey = new Map()));
  let served = byKey.get(key);
  if (served) return served;
  served = new Map();
  for (const trip of new Set(targets.flatMap((target) => tripsAt(tt, target)))) {
    // Walk the trip backwards: every stop before a call at a target can reach it.
    let best = -1;
    for (let k = trip.stops.length - 1; k >= 0; k--) {
      const name = tt.stopNames[trip.stops[k][0]];
      const i = targets.indexOf(name);
      if (i >= 0) {
        if (canAlight(trip, k)) best = best < 0 ? i : Math.min(best, i);
        continue;
      }
      if (best < 0 || !canBoard(trip, k) || targets.some((x) => samePlace(x, name))) continue;
      const known = served.get(name);
      if (known === undefined || best < known) served.set(name, best);
    }
  }
  byKey.set(key, served);
  return served;
}

/**
 * The stop nearest to `here`, within `maxM`, with a bus that later calls at one of `targets` (one place's stops,
 * preferred first), and the target it goes to. The targets themselves aren't candidates. Null when none.
 */
export function nearestStopServing(
  tt: Timetable,
  here: [number, number],
  targets: string[],
  maxM = Infinity,
): { from: string; to: string; distance: number } | null {
  let best: { from: string; to: string; distance: number } | null = null;
  for (const [from, i] of servedTargets(tt, targets)) {
    const c = tt.stopCoords[from];
    if (!c) continue;
    const distance = distanceM(here, c);
    if (distance > maxM) continue;
    if (!best || rank(tt, from, distance) < rank(tt, best.from, best.distance)) best = { from, to: targets[i], distance };
  }
  return best;
}

/** A realtime time this far from the schedule belongs to the same trip on another day. */
export const SAME_RUN_MS = 2 * 3600_000;

/**
 * Whether the feed's update of `trip` (IDs are the same every day) is about its run on the service day starting at
 * `base`: its times are near that day's schedule. Without any time (cancelled trip, skipped stops), the run ending
 * between 6 h before the feed (it lingers there) and 18 h after it (tonight's buses, not tomorrow's).
 */
export function updateIsFor(rt: RealtimeFeed, trip: BusTrip, base: number): boolean {
  const update = rt.trips.get(trip.id);
  if (!update) return false;
  let timed = false;
  for (const [id, s] of trip.stops) {
    const at = update.stops.get(id);
    if (at == null) continue;
    timed = true;
    if (Math.abs(at - (base + s * 1000)) < SAME_RUN_MS) return true;
  }
  if (timed) return false;
  if (!rt.timestamp) return true; // undated feed: can't tell
  const ahead = base + trip.stops[trip.stops.length - 1][1] * 1000 - rt.timestamp;
  return ahead >= -6 * 3600_000 && ahead < 18 * 3600_000;
}

type Leg = { trip: BusTrip; dep: StopTime; arr: StopTime };

// Legs only depend on the timetable and the stops: computed once, not on every clock tick / realtime update.
const legsCache = new WeakMap<Timetable, Map<string, Leg[]>>();
function cachedLegs(tt: Timetable, key: string, compute: () => Leg[]): Leg[] {
  let byKey = legsCache.get(tt);
  if (!byKey) legsCache.set(tt, (byKey = new Map()));
  let legs = byKey.get(key);
  if (!legs) byKey.set(key, (legs = compute()));
  return legs;
}

/** Departures of `legs` (yesterday's, today's and tomorrow's services), realtime applied, soonest first. */
function departuresOf(tt: Timetable, rt: RealtimeFeed | null, legs: Leg[], now: number, count: number): Departure[] {
  const today = parisParts(new Date(now)).day;
  const out: Departure[] = [];
  for (const day of [addDays(today, -1), today, addDays(today, 1)]) {
    const base = serviceDayStart(day);
    const services = servicesOn(tt, day);
    for (const { trip, dep, arr } of legs) {
      if (!services.has(trip.service)) continue;
      const scheduled = base + dep[1] * 1000;
      const scheduledArrival = base + arr[1] * 1000;
      if (scheduled < now - 3600_000 || scheduled > now + 24 * 3600_000) continue;

      // Realtime: trip updates carry absolute times per stop; ignore matches far
      // from the schedule (they belong to the same trip on another day).
      const update = rt && updateIsFor(rt, trip, base) ? rt.trips.get(trip.id) : undefined;
      const near = (t: number | null | undefined, ref: number) => (t != null && Math.abs(t - ref) < SAME_RUN_MS ? t : null);
      const rtDep = update ? near(update.stops.get(dep[0]), scheduled) : null;
      const rtArr = update ? near(update.stops.get(arr[0]), scheduledArrival) : null;
      const expected = rtDep ?? scheduled;
      if (expected < now - 30_000) continue; // gone

      out.push({
        tripId: trip.id,
        line: trip.line,
        scheduled,
        expected,
        arrival: rtArr ?? scheduledArrival + (expected - scheduled),
        realtime: rtDep != null,
        canceled: !!update?.canceled || (!!update?.stops.has(dep[0]) && update.stops.get(dep[0]) === null),
        limited: trip.limited,
        headsign: trip.headsign,
        ...(trip.network && { network: trip.network }),
      });
    }
  }
  return out.sort((a, b) => a.expected - b.expected).slice(0, count);
}

/** Next `count` departures from stop `fromName` that later call at `toName` (any kept line). */
export function nextDepartures(
  tt: Timetable,
  rt: RealtimeFeed | null,
  fromName: string,
  toName: string,
  now: number,
  count = 3,
): Departure[] {
  if (samePlace(fromName, toName)) return [];
  // Per trip: first call at `from`, then the first call at `to` after it.
  const legs = cachedLegs(tt, `trip\n${fromName}\n${toName}`, () => {
    const out: Leg[] = [];
    for (const trip of tripsAt(tt, fromName)) {
      const i = trip.stops.findIndex(([id], k) => tt.stopNames[id] === fromName && canBoard(trip, k));
      if (i < 0) continue;
      const j = trip.stops.findIndex(([id], k) => k > i && tt.stopNames[id] === toName && canAlight(trip, k));
      if (j > 0) out.push({ trip, dep: trip.stops[i], arr: trip.stops[j] });
    }
    return out;
  });
  return departuresOf(tt, rt, legs, now, count);
}

/**
 * Next `count` departures of every line from stop `name`, whatever their destination
 * (arrival = terminus). Buses ending there aren't departures: a call counts only if
 * the bus then goes on to another place (so "St Lazare → Université" at the end of a
 * trip is an arrival, see samePlace).
 */
export function stopDepartures(tt: Timetable, rt: RealtimeFeed | null, name: string, now: number, count = 6): Departure[] {
  const legs = cachedLegs(tt, `stop\n${name}`, () => {
    const out: Leg[] = [];
    for (const trip of tripsAt(tt, name)) {
      const names = trip.stops.map(([id]) => tt.stopNames[id]);
      // Last call somewhere else: a call at `name` before it is a departure.
      let lastElsewhere = -1;
      for (let k = names.length - 1; k >= 0; k--)
        if (!samePlace(names[k], name)) {
          lastElsewhere = k;
          break;
        }
      const i = names.findIndex((n, k) => n === name && k < lastElsewhere && canBoard(trip, k));
      if (i >= 0) out.push({ trip, dep: trip.stops[i], arr: trip.stops[trip.stops.length - 1] });
    }
    return out;
  });
  return departuresOf(tt, rt, legs, now, count);
}
