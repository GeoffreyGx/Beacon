import type { RoomEvent } from '../edt-core';
import { toIcs } from '../ics';
import { flush, freshModule, json, mockFetch } from '../../../tests/helpers';

const DAY = 86_400_000;
const HASH = `def50200${'a'.repeat(64)}`;
const EXPORT_URL = `https://edt-api.univ-avignon.fr/api/exportAgenda/tdoption/${HASH}`;

/** One base time for every event (whole minutes, like the exports). */
const BASE = Math.floor(Date.now() / 60_000) * 60_000;

function event(days: number, hour: number, subject: string, room = 'S1'): RoomEvent {
  const start = BASE + days * DAY + hour * 3_600_000;
  return {
    start: new Date(start).toISOString(),
    end: new Date(start + 3_600_000).toISOString(),
    title: `Matière : ${subject}\nSalle : ${room}\nType : CM\n`,
    type: 'CM',
    code: null,
    memo: null,
    favori: '',
  };
}
const V1 = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux')];
const V2 = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux', 'S5')];
const ics = (events: RoomEvent[], validUntil = Date.now() + 60 * DAY) =>
  toIcs({ name: 'L1 Info', validFrom: Date.now() - 60 * DAY, validUntil, events });

/** The module with fake task modules (registration state in `tasks`) and its neighbours. */
function load() {
  return freshModule(() => {
    const tasks = { registered: false, register: jest.fn(), unregister: jest.fn() };
    jest.doMock('expo-task-manager', () => ({
      defineTask: jest.fn(),
      isTaskRegisteredAsync: async () => tasks.registered,
    }));
    jest.doMock('expo-background-task', () => ({
      BackgroundTaskResult: { Success: 1, Failed: 2 },
      BackgroundTaskStatus: { Restricted: 1, Available: 2 },
      registerTaskAsync: async (...args: unknown[]) => {
        tasks.registered = true;
        tasks.register(...args);
      },
      unregisterTaskAsync: async (...args: unknown[]) => {
        tasks.registered = false;
        tasks.unregister(...args);
      },
      getStatusAsync: async () => 2,
      triggerTaskWorkerForTestingAsync: jest.fn(),
    }));
    // Beacon server at https://beacon.test (instant mode), through the global fetch.
    jest.doMock('../beaconApi', () => ({
      beaconApiAvailable: true,
      beaconRequest: async (path: string, init: RequestInit, o: { read?: (r: Response) => Promise<unknown> } = {}) => {
        const res = await fetch(`https://beacon.test${path}`, init);
        return o.read ? o.read(res) : res;
      },
    }));
    return {
      tasks,
      bg: require('../edtBackground') as typeof import('../edtBackground'),
      changes: require('../edtChanges') as typeof import('../edtChanges'),
      history: require('../edtHistory') as typeof import('../edtHistory'),
      watch: require('../edtWatch') as typeof import('../edtWatch'),
      push: require('../edtPush') as typeof import('../edtPush'),
      time: require('../time') as typeof import('../time'),
      notifications: require('expo-notifications') as typeof import('../../../tests/mocks/expo-notifications'),
    };
  });
}

describe('checkTimetable (periodic mode)', () => {
  it('does nothing before the app has loaded the watched timetable', async () => {
    const { bg } = load();
    const fetch = mockFetch(() => new Response(ics(V2)));
    expect(await bg.checkTimetable()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('downloads the export (no token), records the changes and sends a notification listing them', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    const fetch = mockFetch(() => new Response(ics(V2), { headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }));

    const changes = await m.bg.checkTimetable();
    expect(changes.map((c) => c.kind)).toEqual(['moved']);
    expect(String(fetch.mock.calls[0][0])).toBe(EXPORT_URL);
    expect(new Headers(fetch.mock.calls[0][1]?.headers).has('token')).toBe(false);

    await m.history.reloadChangeHistory();
    // In the language saved with the snapshot (English in this fresh module copy): the prefs may be locked.
    expect(m.notifications.scheduled).toEqual([
      {
        content: {
          title: 'Timetable changed',
          // The events are relative to now: the day label is today's + 2 days, in Paris.
          body: `🔁 ${m.time.shortDayLabel(m.time.parisParts(new Date(V2[1].start)).day)} · Réseaux: S1 → S5`,
          data: { url: '/changes' },
        },
        trigger: null,
      },
    ]);
    // Reported once: the snapshot now holds the new version.
    expect(await m.bg.checkTimetable()).toEqual([]);
    expect(m.notifications.scheduled).toHaveLength(1);
    expect((await m.watch.getWatchLink())?.validUntil).toBeGreaterThan(Date.now());
  });

  it('marks a refused link and waits for the next foreground load', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    const fetch = mockFetch(() => new Response('<html><title>404 Not Found</title></html>', { status: 404 }));
    await expect(m.bg.checkTimetable()).rejects.toThrow('ICS export unavailable (404)');
    expect((await m.watch.getWatchLink())?.broken).toBe(true);
    expect(await m.bg.checkTimetable()).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);

    // The next load hands out a fresh link.
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: 'def50200cccccccccccccccccccccccc' });
    expect(await m.watch.getWatchLink()).toMatchObject({ hashUrl: 'def50200cccccccccccccccccccccccc' });
  });

  it('compares nothing once the export period is over (every class would look removed)', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    mockFetch(() => new Response(ics([], Date.now() - DAY)));
    expect(await m.bg.checkTimetable()).toEqual([]);
    expect(m.notifications.scheduled).toEqual([]);
    expect((await m.watch.getWatchLink())?.validUntil).toBeLessThan(Date.now());
    // Outdated: no more downloads until a foreground load replaces it.
    const fetch = mockFetch(() => new Response(ics(V2)));
    expect(await m.bg.checkTimetable()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores a link saved for another timetable', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    await m.changes.timetableLoaded(2, { events: V1, hashUrl: null }); // snapshot of 2, link of 1
    const fetch = mockFetch(() => new Response(ics(V2)));
    expect(await m.bg.checkTimetable()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('notification mode', () => {
  it('periodic registers the task (2 h) after the permission, off unregisters it', async () => {
    const m = load();
    expect(await m.bg.setEdtNotifyMode('periodic')).toBeNull();
    expect(m.tasks.register).toHaveBeenCalledWith('beacon-edt-check', { minimumInterval: 120 });
    expect(await m.bg.setEdtNotifyMode('off')).toBeNull();
    expect(m.tasks.unregister).toHaveBeenCalledWith('beacon-edt-check');
  });

  it('stays off when notifications are refused', async () => {
    const m = load();
    m.notifications.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false, status: 'denied' } as never);
    expect(await m.bg.setEdtNotifyMode('periodic')).toBe('denied');
    expect(m.tasks.register).not.toHaveBeenCalled();
  });

  it('instant subscribes on the Beacon server and stops the periodic task; off deletes the subscription', async () => {
    const m = load();
    await m.bg.setEdtNotifyMode('periodic');
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    const calls: string[] = [];
    mockFetch((url, init) => {
      calls.push(`${init.method} ${url}`);
      return init.method === 'POST'
        ? json({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', secret: 's'.repeat(43), status: 'active' }, { status: 201 })
        : new Response(null, { status: 204 });
    });

    expect(await m.bg.setEdtNotifyMode('instant')).toBeNull();
    expect(m.tasks.registered).toBe(false);
    expect(await m.push.hasPushSubscription()).toBe(true);
    expect(await m.bg.setEdtNotifyMode('off')).toBeNull();
    expect(await m.push.hasPushSubscription()).toBe(false);
    expect(calls).toEqual([
      'POST https://beacon.test/v1/notify/subscriptions',
      'DELETE https://beacon.test/v1/notify/subscriptions/0f8fad5b-d9cb-469f-a165-70867728950e',
    ]);
  });

  it('keeps the previous mode when the server refuses instant mode', async () => {
    const m = load();
    await m.bg.setEdtNotifyMode('periodic');
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    mockFetch(() => json({ error: 'disabled' }, { status: 503 }));
    expect(await m.bg.setEdtNotifyMode('instant')).toBe('unavailable');
    expect(m.tasks.registered).toBe(true);
  });

  it('recognises the server’s pushes (APNs payload, FCM data) and nothing else', () => {
    const { bg } = load();
    const notification = (content: object, trigger: object | null) =>
      ({ request: { content: { data: {}, ...content }, trigger } }) as never;
    expect(bg.pushType(notification({}, { type: 'push', payload: { type: 'edt-change', aps: {} } }))).toBe('edt-change');
    expect(bg.pushType(notification({}, { type: 'push', remoteMessage: { data: { type: 'edt-refresh' } } }))).toBe('edt-refresh');
    expect(bg.pushType(notification({ data: { type: 'edt-change' } }, null))).toBe('edt-change');
    expect(bg.pushType(notification({ data: { url: '/changes' } }, null))).toBeNull();
    expect(bg.pushType(notification({}, { type: 'push', payload: { type: 'other' } }))).toBeNull();
  });

  it('a change push checks the timetable without a second notification', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    mockFetch(() => new Response(ics(V2)));
    const changes = await m.bg.checkTimetable({ notify: false });
    expect(changes.map((c) => c.kind)).toEqual(['moved']);
    expect(m.notifications.scheduled).toEqual([]);
  });

  it('sign-out stops the task, deletes the subscription and forgets the link, the snapshot and the history', async () => {
    const m = load();
    await m.changes.timetableLoaded(1, { events: V1, hashUrl: HASH });
    mockFetch((_url, init) =>
      init.method === 'POST'
        ? json({ id: '0f8fad5b-d9cb-469f-a165-70867728950e', secret: 's'.repeat(43), status: 'active' }, { status: 201 })
        : new Response(null, { status: 204 }),
    );
    await m.bg.setEdtNotifyMode('instant');
    await m.bg.setEdtNotifyMode('periodic');
    await m.bg.setEdtNotifyMode('instant');
    await m.history.addChanges([{ kind: 'added', event: V1[0] }]);
    await m.bg.clearEdtWatch();
    await flush();
    expect(m.tasks.registered).toBe(false);
    expect(await m.watch.getWatchLink()).toBeNull();
    expect(await m.watch.readSnapshot()).toBeNull();
    await m.history.reloadChangeHistory();
    const { __store } = require('expo-secure-store') as { __store: Map<string, string> };
    expect([...__store.keys()].filter((k) => !k.startsWith('storage_index'))).toEqual([]);
  });
});
