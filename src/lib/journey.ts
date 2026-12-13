// Journey planner ("Itinéraire"): door-to-door trips over the merged ORIZO + ZOU! timetable (bus.ts, zou.ts),
// with walking to, from and between stops, waits and transfers between the two networks, like a maps app.
//
// Algorithm: Connection Scan (CSA) in rounds. The trips running in the next hours (ORIZO realtime applied) are
// cut into elementary connections (one stop to the next), sorted by departure. Round k gives the earliest arrival
// at every stop with at most k vehicles; after each round, walking transfers (≤ MAX_TRANSFER_M) are added. Riders
// only get on / off where the feed allows it (a coach leaving Avignon takes no one from the coach station to the
// university).
// Like a maps app, rounds are compared on a generalised cost: the arrival, plus TRANSFER_PENALTY_MS per transfer,
// plus the walk to the destination counted WALK_RELUCTANCE times. A round is an option when its cost beats the
// previous option's: one more vehicle must save more than the penalty (no 4-vehicle chain to gain two minutes).
// Later departures come from scanning again just after the previous option leaves. Last, an option is dropped when
// another leaves no earlier, arrives no later and asks less effort (transfers + minutes on foot): walking is kept
// as short as possible, so at a coach station a bus to the campus wins over a long walk when it's no slower, and a
// vehicle is boarded at the stop of its route that needs the least walking (stay on the coach to the stop the bus
// also serves rather than walk to an earlier one). Getting off a ZOU! coach (no real time) leaves a little more
// margin before the next vehicle, as Google Maps does.
// Walking all the way stays when it's short or the fastest way.
//
// Times are ms since the epoch. Walking: straight-line distance × DETOUR at WALK_MPS.
import { canAlight, canBoard, distanceM, serviceDayStart, serviceRuns, type BusTrip, type Network, type Timetable } from './bus';
import type { RealtimeFeed } from './gtfsRt';
import { addDays, parisParts } from './time';

/** Walking speed (≈ 4.3 km/h). */
const WALK_MPS = 1.2;
/** Streets aren't straight lines. */
const DETOUR = 1.25;
/** Longest walk between two stops for a transfer. */
export const MAX_TRANSFER_M = 500;
/** Longest walk between the start / destination point and a stop, and from a stop to a destination stop. */
export const MAX_ACCESS_M = 1200;
/** Up to this far, walking all the way is an option. */
const MAX_WALK_ONLY_M = 2000;
/** A walk this short only leaves the buses that arrive sooner; a longer one stays only when it's the fastest. */
const SHORT_WALK_MS = 12 * 60_000;
/** Getting off and crossing to another platform. */
const MIN_CHANGE_MS = 2 * 60_000;
/** The same after a ZOU! coach: no real time, and intercity roads (Google Maps misses no less). */
const COACH_CHANGE_MS = 3 * 60_000;
/** What a transfer costs: one more vehicle must save more than this; as an effort, a transfer is worth this walk. */
export const TRANSFER_PENALTY_MS = 5 * 60_000;
/** The walk to the destination counts this many times its duration (a bus to the door beats a long walk). */
const WALK_RELUCTANCE = 2;
/** At most this many vehicles (3 transfers). */
const MAX_RIDES = 4;
/** Trips considered after the departure time: ZOU! coaches can be hours apart. */
const HORIZON_MS = 8 * 3600_000;

/** Walking time (ms) and distance (m, rounded) for a straight-line distance. */
export function walk(straightM: number): { ms: number; m: number } {
  const m = straightM * DETOUR;
  return { ms: Math.ceil(m / WALK_MPS) * 1000, m: Math.round(m / 10) * 10 };
}

/** Start or destination: a stop (by name) or a point (the user's position). */
export type Place = { kind: 'stop'; name: string } | { kind: 'point'; coords: [number, number]; label: string };

export type WalkLeg = { kind: 'walk'; from: string; to: string; start: number; end: number; meters: number };
export type RideLeg = {
  kind: 'ride';
  network: Network;
  line: string;
  headsign: string;
  limited: boolean;
  tripId: string;
  /** Stops called at, from boarding to getting off. */
  stops: string[];
  departure: number;
  arrival: number;
  /** Scheduled departure (differs from `departure` with a realtime delay). */
  scheduled: number;
  realtime: boolean;
};
export type Leg = WalkLeg | RideLeg;
export type Journey = {
  legs: Leg[];
  /** When to leave the start. */
  departure: number;
  arrival: number;
  /** Vehicles taken (transfers = rides − 1). */
  rides: number;
  walkMeters: number;
};

const placeName = (p: Place) => (p.kind === 'stop' ? p.name : p.label);

// ---------- stop graph (names, walking transfers) ----------

type Foot = { to: number; ms: number; m: number };
type Graph = { names: string[]; index: Map<string, number>; coords: ([number, number] | undefined)[]; foot: Foot[][] };

const graphs = new WeakMap<Timetable, Graph>();

function graphOf(tt: Timetable): Graph {
  const cached = graphs.get(tt);
  if (cached) return cached;
  const names = [...new Set(Object.values(tt.stopNames))].sort();
  const index = new Map(names.map((n, i) => [n, i]));
  const coords = names.map((n) => tt.stopCoords[n]);
  const foot: Foot[][] = names.map(() => []);
  // Sorted by latitude: only compare stops less than MAX_TRANSFER_M apart north–south.
  const byLat = names.map((_, i) => i).filter((i) => coords[i]);
  byLat.sort((a, b) => coords[a]![0] - coords[b]![0]);
  const maxDLat = MAX_TRANSFER_M / 111_000;
  for (let x = 0; x < byLat.length; x++) {
    const a = byLat[x];
    for (let y = x + 1; y < byLat.length; y++) {
      const b = byLat[y];
      if (coords[b]![0] - coords[a]![0] > maxDLat) break;
      const d = distanceM(coords[a]!, coords[b]!);
      if (d > MAX_TRANSFER_M) continue;
      const w = walk(d);
      foot[a].push({ to: b, ...w });
      foot[b].push({ to: a, ...w });
    }
  }
  const g = { names, index, coords, foot };
  graphs.set(tt, g);
  return g;
}

/**
 * Stops reachable on foot from / to a place, with the walking time and distance. From a stop: the stop and its
 * transfer neighbours. A point, or a destination stop (a campus is a place): every stop within MAX_ACCESS_M, so
 * the last vehicle can be a coach to a stop a few minutes' walk away.
 */
function endpoints(g: Graph, place: Place, role: 'from' | 'to'): Map<number, { ms: number; m: number }> {
  const out = new Map<number, { ms: number; m: number }>();
  let centre: [number, number] | undefined;
  if (place.kind === 'stop') {
    const i = g.index.get(place.name);
    if (i === undefined) return out;
    out.set(i, { ms: 0, m: 0 });
    for (const f of g.foot[i]) out.set(f.to, { ms: f.ms, m: f.m });
    if (role === 'to') centre = g.coords[i];
  } else centre = place.coords;
  if (centre) {
    const here = centre;
    g.coords.forEach((c, i) => {
      if (!c || out.has(i)) return;
      const d = distanceM(here, c);
      if (d <= MAX_ACCESS_M) out.set(i, walk(d));
    });
  }
  return out;
}

// ---------- connections ----------

/** One trip on one service day: expected time at each of its stops (NaN: skipped). */
type Run = { trip: BusTrip; times: number[]; scheduled: number[]; realtime: boolean };
type Connections = {
  runs: Run[];
  dep: Float64Array;
  arr: Float64Array;
  from: Int32Array;
  to: Int32Array;
  run: Int32Array;
  /** Index of the departure / arrival stop in the run. */
  fromPos: Int32Array;
  toPos: Int32Array;
  /** 1 if riders can get on at the departure stop / off at the arrival stop. */
  boardOk: Uint8Array;
  alightOk: Uint8Array;
};

/** Expected times of a trip's stops on the service day starting at `base`, or null if cancelled. */
function runTimes(trip: BusTrip, base: number, rt: RealtimeFeed | null) {
  // Only ORIZO has realtime (zou.ts).
  const update = trip.network ? undefined : rt?.trips.get(trip.id);
  if (update?.canceled) return null;
  const scheduled = trip.stops.map(([, s]) => base + s * 1000);
  let delay = 0;
  let last = -Infinity;
  const times = trip.stops.map(([id], k) => {
    if (update?.stops.has(id)) {
      const at = update.stops.get(id);
      if (at === null) return NaN; // skipped stop
      // A time far from the schedule belongs to the same trip on another day.
      if (at !== undefined && Math.abs(at - scheduled[k]) < 2 * 3600_000) delay = at - scheduled[k];
    }
    last = Math.max(last, scheduled[k] + delay);
    return last;
  });
  return { times, scheduled, realtime: !!update };
}

function buildConnections(tt: Timetable, g: Graph, rt: RealtimeFeed | null, start: number, end: number): Connections {
  const today = parisParts(new Date(start)).day;
  const runs: Run[] = [];
  const list: number[][] = []; // [dep, arr, from, to, run, fromPos, toPos, boardOk, alightOk]
  for (const day of [addDays(today, -1), today, addDays(today, 1)]) {
    const base = serviceDayStart(day);
    for (const trip of tt.trips) {
      if (!serviceRuns(tt, trip.service, day)) continue;
      // Allow an hour of delay either way before looking closer.
      if (base + trip.stops[trip.stops.length - 1][1] * 1000 < start - 3600_000) continue;
      if (base + trip.stops[0][1] * 1000 > end + 3600_000) continue;
      const r = runTimes(trip, base, rt);
      if (!r) continue;
      const runIndex = runs.length;
      runs.push({ trip, ...r });
      let prev = -1;
      for (let k = 0; k < trip.stops.length; k++) {
        if (Number.isNaN(r.times[k])) continue;
        if (prev >= 0 && r.times[prev] >= start && r.times[prev] <= end) {
          const from = g.index.get(tt.stopNames[trip.stops[prev][0]]);
          const to = g.index.get(tt.stopNames[trip.stops[k][0]]);
          if (from !== undefined && to !== undefined) {
            const ok = [canBoard(trip, prev) ? 1 : 0, canAlight(trip, k) ? 1 : 0];
            list.push([r.times[prev], r.times[k], from, to, runIndex, prev, k, ...ok]);
          }
        }
        prev = k;
      }
    }
  }
  list.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const n = list.length;
  const c: Connections = {
    runs,
    dep: new Float64Array(n),
    arr: new Float64Array(n),
    from: new Int32Array(n),
    to: new Int32Array(n),
    run: new Int32Array(n),
    fromPos: new Int32Array(n),
    toPos: new Int32Array(n),
    boardOk: new Uint8Array(n),
    alightOk: new Uint8Array(n),
  };
  list.forEach(([dep, arr, from, to, run, fromPos, toPos, boardOk, alightOk], i) => {
    c.dep[i] = dep;
    c.arr[i] = arr;
    c.from[i] = from;
    c.to[i] = to;
    c.run[i] = run;
    c.fromPos[i] = fromPos;
    c.toPos[i] = toPos;
    c.boardOk[i] = boardOk;
    c.alightOk[i] = alightOk;
  });
  return c;
}

// The latest connections, reused while the timetable, the realtime feed and the time window match (the clock
// ticks and the screen re-renders often; building them takes a moment).
let lastConnections: { tt: Timetable; rt: RealtimeFeed | null; start: number; end: number; c: Connections } | null = null;

function connectionsFor(tt: Timetable, g: Graph, rt: RealtimeFeed | null, from: number): Connections {
  const l = lastConnections;
  if (l && l.tt === tt && l.rt === rt && l.start <= from && from + HORIZON_MS <= l.end) return l.c;
  const start = from - 60_000;
  const end = from + HORIZON_MS + 3600_000;
  const c = buildConnections(tt, g, rt, start, end);
  lastConnections = { tt, rt, start, end, c };
  return c;
}

/** First index with dep ≥ t. */
function lowerBound(dep: Float64Array, t: number) {
  let lo = 0;
  let hi = dep.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dep[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------- scan ----------

type Round = {
  /** Earliest arrival by vehicle at each stop, and the connections boarded / got off for it. */
  veh: Float64Array;
  board: Int32Array;
  alight: Int32Array;
  /** When each stop can be left from after this round (arrival + change), and how that was reached: 0 earlier
   * round, 1 vehicle, 2 on foot. */
  ready: Float64Array;
  src: Int8Array;
  footFrom: Int32Array;
  footMs: Float64Array;
  footM: Float64Array;
  /** Arrival at the destination with at most this many vehicles, the stop got off at, and the generalised cost. */
  arrive: number;
  via: number;
  cost: number;
};

type Endpoints = Map<number, { ms: number; m: number }>;

function scan(c: Connections, g: Graph, access: Endpoints, egress: Endpoints, t0: number): Round[] {
  const n = g.names.length;
  // When a vehicle can be boarded at each stop: arrival + the change time of the vehicle that brought you.
  let ready = new Float64Array(n).fill(Infinity);
  for (const [s, w] of access) ready[s] = Math.min(ready[s], t0 + w.ms);
  const startIdx = lowerBound(c.dep, t0);
  const rounds: Round[] = [];
  let target = Infinity;
  for (let k = 1; k <= MAX_RIDES; k++) {
    const veh = new Float64Array(n).fill(Infinity);
    const board = new Int32Array(n).fill(-1);
    const alight = new Int32Array(n).fill(-1);
    const boarded = new Int32Array(c.runs.length).fill(-1);
    for (let i = startIdx; i < c.dep.length; i++) {
      const dep = c.dep[i];
      if (dep >= target) break; // can't beat the best arrival found so far
      const r = c.run[i];
      if (boarded[r] < 0 && c.boardOk[i] && ready[c.from[i]] <= dep) boarded[r] = i;
      if (boarded[r] < 0) continue;
      const s = c.to[i];
      if (c.alightOk[i] && c.arr[i] < veh[s]) {
        veh[s] = c.arr[i];
        board[s] = boarded[r];
        alight[s] = i;
      }
    }
    const changeAt = (s: number) => (c.runs[c.run[alight[s]]].trip.network === 'zou' ? COACH_CHANGE_MS : MIN_CHANGE_MS);
    const next = Float64Array.from(ready);
    const src = new Int8Array(n);
    const footFrom = new Int32Array(n).fill(-1);
    const footMs = new Float64Array(n);
    const footM = new Float64Array(n);
    for (let s = 0; s < n; s++) {
      if (veh[s] === Infinity) continue;
      const at = veh[s] + changeAt(s);
      if (at < next[s]) {
        next[s] = at;
        src[s] = 1;
      }
    }
    for (let s = 0; s < n; s++) {
      if (veh[s] === Infinity) continue;
      const change = changeAt(s);
      for (const f of g.foot[s]) {
        const at = veh[s] + f.ms + change;
        if (at < next[f.to]) {
          next[f.to] = at;
          src[f.to] = 2;
          footFrom[f.to] = s;
          footMs[f.to] = f.ms;
          footM[f.to] = f.m;
        }
      }
    }
    // Where to get off: the walk to the destination counts WALK_RELUCTANCE times its duration.
    let arrive = Infinity;
    let via = -1;
    let cost = Infinity;
    for (const [s, w] of egress) {
      const weighed = veh[s] + w.ms * WALK_RELUCTANCE;
      if (weighed < cost) {
        cost = weighed;
        arrive = veh[s] + w.ms;
        via = s;
      }
    }
    cost += (k - 1) * TRANSFER_PENALTY_MS;
    rounds.push({ veh, board, alight, ready: next, src, footFrom, footMs, footM, arrive, via, cost });
    // Nothing leaving after the best cost can beat it (cost ≥ arrival ≥ departure).
    if (cost < target) target = cost;
    ready = next;
  }
  return rounds;
}

/** The journey arriving with at most `k` vehicles (rounds[k - 1]). */
function rebuild(
  tt: Timetable,
  g: Graph,
  c: Connections,
  rounds: Round[],
  k: number,
  from: Place,
  to: Place,
  access: Endpoints,
  egress: Endpoints,
  t0: number,
): Journey {
  const legs: Leg[] = [];
  const last = rounds[k - 1];
  const out = egress.get(last.via)!;
  const arrival = last.arrive;
  if (out.ms > 0)
    legs.push({ kind: 'walk', from: g.names[last.via], to: placeName(to), start: arrival - out.ms, end: arrival, meters: out.m });

  // Before the vehicle of round r: when each stop can be left from, and the walk that got you there.
  const readyBefore = (r: number, stop: number) =>
    r === 1 ? t0 + (access.get(stop)?.ms ?? Infinity) : rounds[r - 2].ready[stop];
  const walkTo = (r: number, stop: number) => {
    let q = r - 1;
    while (q > 0 && rounds[q - 1].src[stop] === 0) q--;
    if (q === 0) return access.get(stop)?.ms ?? Infinity;
    return rounds[q - 1].src[stop] === 2 ? rounds[q - 1].footMs[stop] : 0;
  };

  let s = last.via;
  let r = k;
  let firstStop = s;
  while (r > 0) {
    const R = rounds[r - 1];
    const bi = R.board[s];
    const ai = R.alight[s];
    const run = c.runs[c.run[bi]];
    // The scan boards at the first stop of the route reached in time; a later one may need less walking (same
    // vehicle, same arrival): stay on the coach to the stop the bus also serves rather than walk to an earlier one.
    let from = c.fromPos[bi];
    let boardStop = c.from[bi];
    let walked = walkTo(r, boardStop);
    for (let p = from + 1; p < c.toPos[ai] && walked > 0; p++) {
      const stop = g.index.get(tt.stopNames[run.trip.stops[p][0]]);
      if (stop === undefined || Number.isNaN(run.times[p]) || !canBoard(run.trip, p)) continue;
      if (readyBefore(r, stop) > run.times[p]) continue;
      const w = walkTo(r, stop);
      if (w < walked) [from, boardStop, walked] = [p, stop, w];
    }
    const stops: string[] = [];
    for (let p = from; p <= c.toPos[ai]; p++) if (!Number.isNaN(run.times[p])) stops.push(tt.stopNames[run.trip.stops[p][0]]);
    legs.unshift({
      kind: 'ride',
      network: run.trip.network ?? 'orizo',
      line: run.trip.line,
      headsign: run.trip.headsign,
      limited: run.trip.limited,
      tripId: run.trip.id,
      stops,
      departure: run.times[from],
      arrival: c.arr[ai],
      scheduled: run.scheduled[from],
      realtime: run.realtime,
    });
    r--;
    while (r > 0 && rounds[r - 1].src[boardStop] === 0) r--;
    firstStop = boardStop;
    if (r === 0) break;
    const P = rounds[r - 1];
    if (P.src[boardStop] === 2) {
      const q = P.footFrom[boardStop];
      const start = P.veh[q];
      legs.unshift({
        kind: 'walk',
        from: g.names[q],
        to: g.names[boardStop],
        start,
        end: start + P.footMs[boardStop],
        meters: P.footM[boardStop],
      });
      s = q;
    } else s = boardStop;
  }

  const first = legs.find((l): l is RideLeg => l.kind === 'ride')!;
  const inbound = access.get(firstStop)!;
  // Leave so as to reach the first stop when the vehicle leaves (as maps apps show it), not before now.
  const departure = Math.max(t0, first.departure - inbound.ms);
  if (inbound.ms > 0)
    legs.unshift({
      kind: 'walk',
      from: placeName(from),
      to: g.names[firstStop],
      start: departure,
      end: departure + inbound.ms,
      meters: inbound.m,
    });
  const walkMeters = legs.reduce((sum, l) => sum + (l.kind === 'walk' ? l.meters : 0), 0);
  return { legs, departure, arrival, rides: k, walkMeters };
}

/** Walking all the way, when the two places are close enough. */
function walkOnly(g: Graph, from: Place, to: Place, t0: number): Journey | null {
  const at = (p: Place) => (p.kind === 'point' ? p.coords : g.coords[g.index.get(p.name) ?? -1]);
  const a = at(from);
  const b = at(to);
  if (!a || !b) return null;
  const d = distanceM(a, b);
  if (d > MAX_WALK_ONLY_M || (from.kind === 'stop' && to.kind === 'stop' && from.name === to.name)) return null;
  const w = walk(d);
  return {
    legs: [{ kind: 'walk', from: placeName(from), to: placeName(to), start: t0, end: t0 + w.ms, meters: w.m }],
    departure: t0,
    arrival: t0 + w.ms,
    rides: 0,
    walkMeters: w.m,
  };
}

const toMinute = (ms: number) => Math.floor(ms / 60_000);

const signature = (j: Journey) =>
  j.legs.map((l) => (l.kind === 'ride' ? `${l.tripId}@${l.departure}` : `w${l.from}>${l.to}`)).join('|');

/** Effort besides time, in minutes: a transfer weighs TRANSFER_PENALTY_MS, walking its duration. */
const effort = (j: Journey) =>
  (Math.max(0, j.rides - 1) * TRANSFER_PENALTY_MS +
    j.legs.reduce((sum, l) => sum + (l.kind === 'walk' ? l.end - l.start : 0), 0)) /
  60_000;

/**
 * `b` makes `a` pointless. Both leave no earlier than `a`, and either:
 * - `b` arrives no later with less or as much effort (a bus that saves a long walk wins when it's no slower);
 * - or `b` takes no more vehicles and arrives + effort no later: `a` only arrives sooner by walking more than it
 *   saves (or with one more transfer saving less than the penalty).
 * Times are compared to the nearest minute: arriving 50 s sooner doesn't justify one more transfer.
 */
const dominates = (b: Journey, a: Journey) => {
  const [bDep, bArr, aDep, aArr] = [b.departure, b.arrival, a.departure, a.arrival].map((ms) => Math.round(ms / 60_000));
  const [bEffort, aEffort] = [Math.round(effort(b)), Math.round(effort(a))];
  if (bDep < aDep) return false;
  if (bArr <= aArr && bEffort <= aEffort && (bDep > aDep || bArr < aArr || bEffort < aEffort)) return true;
  const [bCost, aCost] = [bArr + bEffort, aArr + aEffort];
  return b.rides <= a.rides && bCost <= aCost && (bDep > aDep || b.rides < a.rides || bCost < aCost);
};

/**
 * Up to `count` journeys from `from` to `to` leaving from `departAt` on, soonest departure first. Uses the ORIZO
 * realtime feed `rt` when given. Empty when either place is unknown or nothing goes there within HORIZON_MS.
 */
export function planJourneys(
  tt: Timetable,
  rt: RealtimeFeed | null,
  from: Place,
  to: Place,
  departAt: number,
  count = 5,
): Journey[] {
  const g = graphOf(tt);
  const access = endpoints(g, from, 'from');
  const egress = endpoints(g, to, 'to');
  const found: Journey[] = [];
  const walking = walkOnly(g, from, to, departAt);
  if (walking) found.push(walking);
  if (access.size && egress.size) {
    const c = connectionsFor(tt, g, rt, departAt);
    // A short walk beats any bus that arrives later.
    const cap = walking && walking.arrival - departAt <= SHORT_WALK_MS ? walking.arrival : Infinity;
    let t = departAt;
    for (let i = 0; i < count * 3; i++) {
      const rounds = scan(c, g, access, egress, t);
      // Fewest vehicles first; one more vehicle only if it beats the previous option's cost (transfer penalty).
      const options: Journey[] = [];
      let bestCost = Infinity;
      rounds.forEach((r, k) => {
        if (r.arrive < cap && r.cost < bestCost) {
          options.push(rebuild(tt, g, c, rounds, k + 1, from, to, access, egress, t));
          bestCost = r.cost;
        }
      });
      if (!options.length) break;
      found.push(...options);
      // Next time: just after the earliest of these options reaches its first vehicle.
      t = Math.min(
        ...options.map((j) => {
          const ride = j.legs.find((l): l is RideLeg => l.kind === 'ride')!;
          return ride.departure - (j.legs[0].kind === 'walk' ? j.legs[0].end - j.legs[0].start : 0) + 60_000;
        }),
      );
      if (t > departAt + HORIZON_MS) break;
    }
  }
  const unique = [...new Map(found.map((j) => [signature(j), j])).values()];
  // Walking all the way (up to MAX_WALK_ONLY_M): only when it's short, or when no vehicle gets there sooner.
  const slowWalk =
    !!walking && walking.arrival - departAt > SHORT_WALK_MS && unique.some((j) => j.rides > 0 && j.arrival < walking.arrival);
  return (
    unique
      .filter((j) => !(slowWalk && j === walking))
      .filter((j) => !unique.some((o) => dominates(o, j)))
      // Leaving in the same minute: the one arriving first.
      .sort((a, b) => toMinute(a.departure) - toMinute(b.departure) || a.arrival - b.arrival)
      .slice(0, count)
  );
}

// ---------- step-by-step summary ----------

export type Step =
  | { kind: 'start'; time: number; place: string }
  | { kind: 'walk'; time: number; minutes: number; meters: number; to: string; final: boolean }
  | { kind: 'wait'; time: number; minutes: number; stop: string }
  | { kind: 'ride'; time: number; leg: RideLeg; minutes: number }
  | { kind: 'alight'; time: number; stop: string; transfer: boolean }
  | { kind: 'arrive'; time: number; place: string };

const minutes = (ms: number) => Math.max(0, Math.round(ms / 60_000));

/**
 * The journey in chronological steps: leave, walk to the stop, wait, ride (line, direction, stops), get off,
 * transfer (walk, wait, next vehicle)…, walk to and arrive at the destination.
 */
export function journeySteps(j: Journey, from: string, to: string): Step[] {
  const steps: Step[] = [{ kind: 'start', time: j.departure, place: from }];
  let at = j.departure; // when the traveller is ready at the current place
  j.legs.forEach((leg, i) => {
    const final = i === j.legs.length - 1;
    if (leg.kind === 'walk') {
      steps.push({
        kind: 'walk',
        time: leg.start,
        minutes: Math.max(1, minutes(leg.end - leg.start)),
        meters: leg.meters,
        to: leg.to,
        final,
      });
      at = leg.end;
      return;
    }
    const stop = leg.stops[0];
    if (leg.departure - at >= 60_000) steps.push({ kind: 'wait', time: at, minutes: minutes(leg.departure - at), stop });
    steps.push({ kind: 'ride', time: leg.departure, leg, minutes: minutes(leg.arrival - leg.departure) });
    const transfer = j.legs.slice(i + 1).some((l) => l.kind === 'ride');
    steps.push({ kind: 'alight', time: leg.arrival, stop: leg.stops[leg.stops.length - 1], transfer });
    at = leg.arrival;
  });
  steps.push({ kind: 'arrive', time: j.arrival, place: to });
  return steps;
}

export type ChainItem = { kind: 'walk'; minutes: number } | { kind: 'wait'; minutes: number } | { kind: 'ride'; leg: RideLeg };

/**
 * The card's chain: walks, rides and the waits at transfers (a minute or more). The wait before the first ride
 * isn't shown (it's the margin to reach the stop in time, see the summary).
 */
export function journeyChain(j: Journey): ChainItem[] {
  const items: ChainItem[] = [];
  let lastEnd: number | null = null;
  let rode = false;
  for (const leg of j.legs) {
    if (leg.kind === 'walk') {
      items.push({ kind: 'walk', minutes: Math.max(1, Math.round((leg.end - leg.start) / 60_000)) });
      lastEnd = leg.end;
      continue;
    }
    if (rode && lastEnd !== null && leg.departure - lastEnd >= 60_000) {
      items.push({ kind: 'wait', minutes: Math.max(1, Math.round((leg.departure - lastEnd) / 60_000)) });
    }
    items.push({ kind: 'ride', leg });
    lastEnd = leg.arrival;
    rode = true;
  }
  return items;
}
