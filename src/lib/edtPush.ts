// Timetable change notifications, "instant" mode: the Beacon server (module `notify` of BeaconServer) polls
// the watched timetable's ICS export and sends a push through APNs / FCM when a class of the next 4 weeks
// changes, with one line per changed class ("🔁 Mar. 3 déc. · Réseaux : 10:00 → 11:00", built by the server
// from the `details` templates below, like notificationBody in edtDiff.ts). The app only subscribes and keeps
// the subscription up to date; its history still gets the details itself (foreground loads, or
// checkTimetable() when a push arrives / is tapped).
//
// Sent to the server (and nothing else): the export link (`hashUrl`, no token, no credentials), this
// device's push token, the platform (+ APNs environment and bundle ID on iOS), the language, the texts of
// the notifications and the line templates (already translated) and the app version. The server keeps the
// subject, room and group of the timetable's classes (encrypted) to describe changes, and the pushes carry
// them through Apple / Google. Opt-in, with a consent dialog
// (EdtNotifySettings). Turning it off, signing out or a failed sign-up deletes the subscription on the server
// (retried until the server confirms, like the statistics opt-out).
//
// Contract (BeaconServer src/modules/notify/index.ts):
//   POST   /v1/notify/subscriptions      → 201 { id, secret, status }
//   PUT    /v1/notify/subscriptions/:id  (Bearer secret; changed fields, {} = heartbeat) → 200 { status }
//   DELETE /v1/notify/subscriptions/:id  (Bearer secret) → 204
//   status 'refresh' = the server can't use the link any more: the next foreground load brings a new one.
import { useEffect } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { beaconApiAvailable, beaconRequest } from './beaconApi';
import { DEMO_HASH_PREFIX } from './demo/edt';
import { CHANGE_EMOJI } from './edtDiff';
import { getWatchLink, updateWatchLink } from './edtWatch';
import { getLang, intlLocale, t } from './i18n';
import { classicalShortNames } from './time';
import { getJson, removeItem, setJson } from './storage';
import { createStore } from './store';

const SUB_KEY = 'edt_push_sub';
const PENDING_DELETE_KEY = 'edt_push_pending_delete';
const PATH = '/v1/notify/subscriptions';
/**
 * Sign-up and link changes wait for the server to download the export from the university (its own limit is
 * 15 s): give them more than beaconRequest's default 10 s, or a slow university looks like an unreachable server.
 */
const SLOW_TIMEOUT_MS = 30_000;
/** The server deletes a subscription after 60 days without news: one heartbeat a day is plenty. */
const HEARTBEAT_MS = 86_400_000;
/**
 * After a quiet sign-up failed (server down, link refused, rate limit), wait this long before trying again
 * on its own: every launch / return to the foreground would otherwise send a new request, and the server
 * allows few sign-ups per hour per IP (campus Wi-Fi users share one). Réglages still tries right away.
 */
const RESUBSCRIBE_BACKOFF_MS = 3_600_000;
let resubscribeAfter = 0;

/** Sign-up from syncPush: at most once per RESUBSCRIBE_BACKOFF_MS after a failure. Never throws. */
async function quietSubscribe() {
  if (Date.now() < resubscribeAfter) return;
  try {
    await subscribe();
    resubscribeAfter = 0;
  } catch {
    resubscribeAfter = Date.now() + RESUBSCRIBE_BACKOFF_MS;
  }
}

/** Dev builds are signed for the APNs sandbox, release builds (TestFlight, App Store) for production. */
const APNS_ENV = __DEV__ ? 'sandbox' : 'production';

type Fields = {
  platform: 'ios' | 'android';
  pushToken: string;
  apnsEnv?: 'sandbox' | 'production';
  bundleId?: string;
  hash: string;
  lang: string;
  texts: { changedTitle: string; changedBody: string; refreshTitle: string; refreshBody: string };
  appVersion: string;
  /** Line templates of detailed pushes (absent in subscriptions saved by older versions). */
  details?: DetailTexts;
};
type DetailTexts = {
  added: string;
  removed: string;
  moved: string;
  more: string;
  locale: string;
  weekdays?: string[];
  months?: string[];
};
type Subscription = { id: string; secret: string; sent: Fields; heartbeatAt: number };
type Credentials = Pick<Subscription, 'id' | 'secret'>;

/** Why subscribing failed, for the message shown in Réglages. */
export type PushFailure =
  | 'noLink' // no export link yet: the watched timetable must be loaded once
  | 'device' // no push token (no Firebase / APNs on this device or build), or the server can't push to it
  | 'unavailable' // the server has the feature off, paused or full
  | 'timetable' // the server couldn't read the timetable's export
  | 'invalid' // the server refused a field (400): an app / server version mismatch
  | 'later' // rate limit, server error, network
  | 'denied'; // notifications refused

export class PushError extends Error {
  /** `detail`: the HTTP status and server error, or the network error (shown in development builds). */
  constructor(
    readonly reason: PushFailure,
    readonly detail = '',
  ) {
    super(`Instant notifications unavailable: ${reason}${detail ? ` (${detail})` : ''}`);
  }
}

// ---- What is sent ----------------------------------------------------------------------

const texts = () => ({
  changedTitle: t('edtNotif.title'),
  changedBody: t('edtNotif.body'),
  refreshTitle: t('edtNotif.refreshTitle'),
  refreshBody: t('edtNotif.refreshBody'),
});

/**
 * Templates of the lines of a detailed push: the history's texts with the day and an emoji in front, as in
 * notificationBody (edtDiff.ts). Placeholders filled by the server: {day} {time} {subject} {room}, and
 * {from} {to} for moves, {count} for the last line.
 */
export const detailTexts = (): DetailTexts => ({
  added: `${CHANGE_EMOJI.added} {day} · ${t('edtChanges.added')}`,
  removed: `${CHANGE_EMOJI.removed} {day} · ${t('edtChanges.removed')}`,
  moved: `${CHANGE_EMOJI.moved} {day} · ${t('edtChanges.moved')}`,
  more: t('edtNotif.more'),
  locale: intlLocale(),
  ...classicalShortNames(),
});

/** The link the server should poll: the saved one, unless it is known to be unusable. */
async function usableLink() {
  const link = await getWatchLink();
  if (!link || link.broken || link.hashUrl.startsWith(DEMO_HASH_PREFIX)) return null;
  if (link.validUntil !== null && Date.now() >= link.validUntil) return null;
  return link.hashUrl;
}

/** The device's push token as last seen (asked here or reported by a token event). */
let knownToken: string | null = null;

async function pushToken(): Promise<string> {
  const token = await Notifications.getDevicePushTokenAsync();
  if (typeof token.data !== 'string' || !token.data) throw new Error('no push token');
  knownToken = token.data;
  return token.data;
}

/**
 * For the push-token listener: whether `token` is new (then sync). Asking iOS for the token (syncPush does)
 * fires a token event too, with the same token: syncing on every event looped forever (thousands of keychain
 * reads a second, a hot phone).
 */
export function isNewPushToken(token: string): boolean {
  if (token === knownToken) return false;
  knownToken = token;
  return true;
}

function deviceFields(token: string): Pick<Fields, 'platform' | 'pushToken' | 'apnsEnv' | 'bundleId'> {
  if (Platform.OS === 'ios') {
    const bundleId = Constants.expoConfig?.ios?.bundleIdentifier;
    return { platform: 'ios', pushToken: token, apnsEnv: APNS_ENV, ...(bundleId && { bundleId }) };
  }
  return { platform: 'android', pushToken: token };
}

const appVersion = () => Constants.expoConfig?.version ?? '0';

// ---- Requests --------------------------------------------------------------------------

type Answer = { status: number; body: { id?: string; secret?: string; status?: string; error?: string } };

const request = (path: string, init: RequestInit, timeoutMs?: number): Promise<Answer> =>
  beaconRequest(path, init, {
    timeoutMs,
    read: async (res) => ({ status: res.status, body: ((await res.json().catch(() => null)) ?? {}) as Answer['body'] }),
  });

// ---- Availability -------------------------------------------------------------------------

/** Whether the server can push to this device: undefined until it answered (GET /v1/notify). */
const availability = createStore<{ offered: boolean | undefined }>({ offered: beaconApiAvailable ? undefined : false });
let askingAvailability: Promise<void> | null = null;

/**
 * Asks the server, once per launch, whether instant mode can be offered here (NOTIFY_ENABLED and this
 * platform's push keys). A server without the route (older than 1.2.1) means no. Offline: asked again next
 * time. Never throws.
 */
export function checkPushAvailability(): Promise<void> {
  if (!beaconApiAvailable) return Promise.resolve();
  return (askingAvailability ??= request('/v1/notify', {})
    .then(({ status, body }) => {
      const platforms = (body as { platforms?: unknown }).platforms;
      availability.set({ offered: status === 200 && Array.isArray(platforms) && platforms.includes(Platform.OS) });
    })
    .catch(() => {
      askingAvailability = null;
    }));
}

/** Whether to offer instant notifications (false until the server said yes). */
export const isPushAvailable = () => availability.get().offered === true;

/** Same, as a hook that asks the server the first time. */
export function usePushAvailable(): boolean {
  useEffect(() => {
    checkPushAvailability();
  }, []);
  return availability.useValue().offered === true;
}

const describe = ({ status, body }: Answer) =>
  `HTTP ${status}${body.error ? ` ${body.error}` : ''}${(body as { field?: string }).field ? ` ${(body as { field?: string }).field}` : ''}`;
const networkError = (e: unknown) => new PushError('later', e instanceof Error ? e.message : String(e));

const authed = (secret: string, init: RequestInit): RequestInit => ({
  ...init,
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
});

function failure({ status, body }: Answer): PushFailure {
  if (status === 422) return body.error === 'feed' ? 'timetable' : 'device';
  if (status === 502) return 'timetable';
  if (status === 503) return 'unavailable';
  if (status === 400) return 'invalid';
  return 'later';
}

// ---- Saved state ------------------------------------------------------------------------

const readSub = () => getJson<Subscription>(SUB_KEY).catch(() => null);
const saveSub = (sub: Subscription) => setJson(SUB_KEY, sub);
const pendingDeletes = async () => (await getJson<Credentials[]>(PENDING_DELETE_KEY).catch(() => null)) ?? [];

/** Deletes the subscriptions turned off earlier; keeps the ones the server hasn't confirmed. Never throws. */
async function flushPendingDeletes() {
  const pending = await pendingDeletes();
  if (!pending.length) return;
  const left: Credentials[] = [];
  for (const c of pending) {
    const status = await request(`${PATH}/${encodeURIComponent(c.id)}`, authed(c.secret, { method: 'DELETE' }))
      .then((a) => a.status)
      .catch(() => 0);
    // 204 deleted; 401 / 404: the server has nothing (left) for these credentials.
    if (!(status === 204 || status === 401 || status === 404)) left.push(c);
  }
  if (left.length) await setJson(PENDING_DELETE_KEY, left);
  else await removeItem(PENDING_DELETE_KEY);
}

/** Forgets the subscription here and queues its deletion on the server. */
async function dropSub(sub: Credentials) {
  await setJson(PENDING_DELETE_KEY, [...(await pendingDeletes()), { id: sub.id, secret: sub.secret }]);
  await removeItem(SUB_KEY);
}

// One operation at a time: a heartbeat must not race a sign-up or a deletion.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ---- Public API -------------------------------------------------------------------------

async function subscribe(): Promise<void> {
  const hash = await usableLink();
  if (!hash) throw new PushError('noLink');
  const token = await pushToken().catch((e: unknown) => {
    throw new PushError('device', e instanceof Error ? e.message : String(e));
  });
  const fields: Fields = {
    ...deviceFields(token),
    hash,
    lang: getLang(),
    texts: texts(),
    details: detailTexts(),
    appVersion: appVersion(),
  };

  // A subscription left in the keychain (e.g. iOS keeps it across a reinstall): update it rather than
  // creating a second one for the same device.
  const old = await readSub();
  if (old) {
    const res = await request(
      `${PATH}/${encodeURIComponent(old.id)}`,
      authed(old.secret, { method: 'PUT', body: JSON.stringify(fields) }),
      SLOW_TIMEOUT_MS,
    ).catch((e: unknown) => {
      throw networkError(e);
    });
    if (res.status === 200) {
      await saveSub({ ...old, sent: fields, heartbeatAt: Date.now() });
      return;
    }
    if (res.status !== 401 && res.status !== 404) throw new PushError(failure(res), describe(res));
    await removeItem(SUB_KEY); // gone on the server: start again
  }

  const res = await request(
    PATH,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) },
    SLOW_TIMEOUT_MS,
  ).catch((e: unknown) => {
    throw networkError(e);
  });
  if (res.status !== 201 || !res.body.id || !res.body.secret) throw new PushError(failure(res), describe(res));
  await saveSub({ id: res.body.id, secret: res.body.secret, sent: fields, heartbeatAt: Date.now() });
}

/** Turns instant notifications on for this device (Réglages). Throws a PushError when it can't. */
export const subscribePush = () =>
  serial(async () => {
    await subscribe();
    resubscribeAfter = 0;
  });

/** Turns them off: deleted on the server now, or at a later launch if it can't be reached. Never throws. */
export const unsubscribePush = () =>
  serial(async () => {
    const sub = await readSub();
    if (sub) await dropSub(sub);
    await flushPendingDeletes();
  });

/** A sync waiting for its turn: further calls join it rather than queueing more of the same. */
let waiting: { enabled: boolean; run: Promise<void> } | null = null;

/**
 * Keeps the subscription in step (launch, back to the foreground, new push token, new link, other
 * language): sends what changed, else a heartbeat once a day. `enabled` = instant mode is on. Never throws.
 */
export function syncPush(enabled: boolean): Promise<void> {
  if (waiting?.enabled === enabled) return waiting.run;
  const run = serial(async () => {
    if (waiting?.run === run) waiting = null;
    await doSyncPush(enabled);
  });
  waiting = { enabled, run };
  return run;
}

async function doSyncPush(enabled: boolean) {
  if (!beaconApiAvailable) return;
  await flushPendingDeletes();
  if (!enabled) {
    // Instant mode off but a subscription is still saved (mode changed while offline, data restored…).
    const stale = await readSub();
    if (stale) {
      await dropSub(stale);
      await flushPendingDeletes();
    }
    return;
  }
  const sub = await readSub();
  if (!sub) {
    // Deleted by the server (dead token, 60 days without news…): sign up again, quietly.
    await quietSubscribe();
    return;
  }

  const patch: Partial<Fields> = {};
  const token = await pushToken().catch(() => null);
  if (token && token !== sub.sent.pushToken) Object.assign(patch, deviceFields(token));
  const hash = await usableLink();
  if (hash && hash !== sub.sent.hash) patch.hash = hash;
  if (getLang() !== sub.sent.lang) Object.assign(patch, { lang: getLang(), texts: texts() });
  // Other language, or a subscription from a version without detailed pushes.
  const details = detailTexts();
  if (JSON.stringify(details) !== JSON.stringify(sub.sent.details)) patch.details = details;
  if (appVersion() !== sub.sent.appVersion) patch.appVersion = appVersion();
  if (!Object.keys(patch).length && Date.now() - sub.heartbeatAt < HEARTBEAT_MS) return;

  const res = await request(
    `${PATH}/${encodeURIComponent(sub.id)}`,
    authed(sub.secret, { method: 'PUT', body: JSON.stringify(patch) }),
    patch.hash ? SLOW_TIMEOUT_MS : undefined,
  ).catch(() => null);
  if (!res) return; // offline: next time
  if (res.status === 401 || res.status === 404) {
    await removeItem(SUB_KEY);
    await quietSubscribe();
    return;
  }
  if (res.status !== 200) return;
  const sent = { ...sub.sent, ...patch };
  await saveSub({ ...sub, sent, heartbeatAt: Date.now() });
  // The server can't use the link any more: have the next foreground load replace it.
  if (res.body.status === 'refresh') await updateWatchLink({ hashUrl: sent.hash, broken: true });
}

/** Sign-out: delete the subscription (now or later). */
export const clearPush = unsubscribePush;

/** Whether a subscription is saved on this device (dev tools, tests). */
export const hasPushSubscription = async () => (await readSub()) !== null;
