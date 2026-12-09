import { flush, freshModule, headersOf, json, mockFetch } from '../../../tests/helpers';

const BEACON = 'https://beacon.test';
const SUBS = `${BEACON}/v1/notify/subscriptions`;
const HASH = `def50200${'a'.repeat(64)}`;
const HASH2 = `def50200${'b'.repeat(64)}`;
const TOKEN = 'ab'.repeat(32);
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const SECRET = 's'.repeat(43);

/** edtPush with a fake Beacon server at BEACON (requests go through the global fetch: mockFetch()). */
/** iOS (the test environment's platform; Android: edtPush.android.test.ts). */
function load() {
  return freshModule(() => {
    jest.doMock('../beaconApi', () => ({
      beaconApiAvailable: true,
      beaconRequest: async (path: string, init: RequestInit, o: { read?: (r: Response) => Promise<unknown> } = {}) => {
        const res = await fetch(`${BEACON}${path}`, init);
        return o.read ? o.read(res) : res;
      },
    }));
    return {
      push: require('../edtPush') as typeof import('../edtPush'),
      watch: require('../edtWatch') as typeof import('../edtWatch'),
      storage: require('../storage') as typeof import('../storage'),
      notifications: require('expo-notifications') as typeof import('../../../tests/mocks/expo-notifications'),
    };
  });
}

const body = (init: RequestInit | undefined) => JSON.parse(String(init?.body)) as Record<string, unknown>;

/** A server that accepts everything; `calls` lists "METHOD url". */
function server(handler?: (method: string, url: string, init: RequestInit) => Response | undefined) {
  const calls: string[] = [];
  const fetch = mockFetch((url, init) => {
    const method = init.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const custom = handler?.(method, url, init);
    if (custom) return custom;
    if (method === 'POST') return json({ id: ID, secret: SECRET, status: 'active' }, { status: 201 });
    if (method === 'PUT') return json({ status: 'active' });
    return new Response(null, { status: 204 });
  });
  return { calls, fetch };
}

async function subscribed(m: ReturnType<typeof load>) {
  await m.watch.offerWatchLink(-1, HASH);
  server();
  await m.push.subscribePush();
}

describe('checkPushAvailability', () => {
  const offered = async (answer: Response | Error) => {
    const m = load();
    const fetch = mockFetch(() => {
      if (answer instanceof Error) throw answer;
      return answer.clone();
    });
    await m.push.checkPushAvailability();
    return { value: m.push.isPushAvailable(), fetch, m };
  };

  it('offers instant mode only when the server lists this platform', async () => {
    expect((await offered(json({ enabled: true, platforms: ['ios', 'android'] }))).value).toBe(true);
    expect((await offered(json({ enabled: true, platforms: ['android'] }))).value).toBe(false);
    expect((await offered(json({ enabled: false, platforms: [] }))).value).toBe(false);
  });

  it('a server without the route (before 1.2.1) means no; asked once per launch', async () => {
    const { value, fetch, m } = await offered(json({ error: 'Not found' }, { status: 404 }));
    expect(value).toBe(false);
    expect(fetch.mock.calls[0][0]).toBe(`${BEACON}/v1/notify`);
    await m.push.checkPushAvailability();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('offline: not offered, asked again next time', async () => {
    const { value, fetch, m } = await offered(new Error('offline'));
    expect(value).toBe(false);
    await m.push.checkPushAvailability();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('subscribePush', () => {
  it('sends the export link, the push token and the translated texts, then keeps the credentials', async () => {
    const m = load();
    await m.watch.offerWatchLink(-1, HASH);
    const { fetch } = server();
    await m.push.subscribePush();

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(SUBS);
    expect(init?.method).toBe('POST');
    expect(body(init)).toMatchObject({
      platform: 'ios',
      pushToken: TOKEN,
      apnsEnv: 'sandbox', // development build (__DEV__); release builds send 'production'
      hash: HASH,
      lang: 'en',
      texts: {
        changedTitle: 'Timetable changed',
        changedBody: 'Tap to see the changes.',
        refreshTitle: 'Timetable notifications paused',
        refreshBody: 'Open Beacon to keep getting notified of timetable changes.',
      },
    });
    expect(typeof body(init).appVersion).toBe('string');
    expect(await m.push.hasPushSubscription()).toBe(true);
  });

  it('sends the templates of detailed pushes: the history texts with an emoji and the day', async () => {
    const m = load();
    await m.watch.offerWatchLink(-1, HASH);
    const { fetch } = server();
    await m.push.subscribePush();
    expect(body(fetch.mock.calls[0][1]).details).toEqual({
      added: '➕ {day} · New: {subject}, {time}, {room}',
      removed: '❌ {day} · Cancelled or removed: {subject}, {time}',
      moved: '🔁 {day} · {subject}: {from} → {to}',
      more: '+{count} more changes',
      locale: 'en-GB',
    });
  });

  it('needs an export link, and never sends a demo or refused one', async () => {
    const m = load();
    const { fetch } = server();
    await expect(m.push.subscribePush()).rejects.toMatchObject({ reason: 'noLink' });
    await m.watch.offerWatchLink(-1, 'beacon-demo-export-1');
    await expect(m.push.subscribePush()).rejects.toMatchObject({ reason: 'noLink' });
    await m.watch.offerWatchLink(-1, HASH); // replaces nothing: same timetable, fresh link
    await m.watch.clearWatchLink();
    await m.watch.offerWatchLink(-1, HASH);
    await m.watch.updateWatchLink({ hashUrl: HASH, broken: true });
    await expect(m.push.subscribePush()).rejects.toMatchObject({ reason: 'noLink' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('turns the server answers into a reason to show', async () => {
    const cases: [Response, string][] = [
      [json({ error: 'disabled' }, { status: 503 }), 'unavailable'],
      [json({ error: 'platform' }, { status: 422 }), 'device'],
      [json({ error: 'feed' }, { status: 422 }), 'timetable'],
      [json({ error: 'upstream' }, { status: 502 }), 'timetable'],
      [new Response(null, { status: 429 }), 'later'],
    ];
    for (const [res, reason] of cases) {
      const m = load();
      await m.watch.offerWatchLink(-1, HASH);
      server(() => res);
      await expect(m.push.subscribePush()).rejects.toMatchObject({ reason });
      expect(await m.push.hasPushSubscription()).toBe(false);
      await m.watch.clearWatchLink();
    }
  });

  it('fails without a push token (no Firebase / APNs)', async () => {
    const m = load();
    await m.watch.offerWatchLink(-1, HASH);
    m.notifications.getDevicePushTokenAsync.mockRejectedValueOnce(new Error('no aps-environment'));
    const { fetch } = server();
    await expect(m.push.subscribePush()).rejects.toMatchObject({ reason: 'device' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reuses a subscription left in the keychain (iOS reinstall) instead of creating another', async () => {
    const m = load();
    await subscribed(m);
    const { calls } = server();
    await m.push.subscribePush();
    expect(calls).toEqual([`PUT ${SUBS}/${ID}`]);
  });
});

describe('syncPush', () => {
  it('asking for the token reports it again (iOS): that event must not sync again (it looped forever)', async () => {
    const m = load();
    await subscribed(m);
    server();
    // What useEdtTaskSync does with token events, and what iOS does when asked for the token.
    let syncs = 0;
    const onTokenEvent = (token: string) => {
      if (m.push.isNewPushToken(token)) {
        syncs++;
        m.push.syncPush(true);
      }
    };
    m.notifications.getDevicePushTokenAsync.mockImplementation(async () => {
      onTokenEvent(TOKEN);
      return { type: 'ios', data: TOKEN };
    });
    await m.push.syncPush(true);
    await flush(20);
    expect(syncs).toBeLessThanOrEqual(1);
    expect(m.notifications.getDevicePushTokenAsync.mock.calls.length).toBeLessThanOrEqual(2);
    expect(m.push.isNewPushToken(TOKEN)).toBe(false);
    expect(m.push.isNewPushToken('cd'.repeat(32))).toBe(true); // a real change still syncs
  });

  it('calls made while one is waiting join it', async () => {
    const m = load();
    await subscribed(m);
    server();
    m.notifications.getDevicePushTokenAsync.mockClear();
    await Promise.all(Array.from({ length: 50 }, () => m.push.syncPush(true)));
    expect(m.notifications.getDevicePushTokenAsync.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('sends nothing more the same day when nothing changed', async () => {
    const m = load();
    await subscribed(m);
    const { fetch } = server();
    await m.push.syncPush(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the templates to a subscription saved by a version without detailed pushes', async () => {
    const m = load();
    await subscribed(m);
    const saved = (await m.storage.getJson<{ sent: Record<string, unknown> }>('edt_push_sub'))!;
    delete saved.sent.details;
    await m.storage.setJson('edt_push_sub', saved);
    const { fetch } = server();
    await m.push.syncPush(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Object.keys(body(fetch.mock.calls[0][1]))).toEqual(['details']);
    await m.push.syncPush(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends a new link, with the secret', async () => {
    const m = load();
    await subscribed(m);
    await m.watch.updateWatchLink({ hashUrl: HASH, broken: true });
    await m.watch.offerWatchLink(-1, HASH2);
    const { fetch } = server();
    await m.push.syncPush(true);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${SUBS}/${ID}`);
    expect(headersOf(init)).toMatchObject({ authorization: `Bearer ${SECRET}` });
    expect(body(init)).toEqual({ hash: HASH2 });
  });

  it('marks the link refused when the server answers "refresh" (the next load replaces it)', async () => {
    const m = load();
    await subscribed(m);
    m.notifications.getDevicePushTokenAsync.mockResolvedValueOnce({ type: 'ios', data: 'cd'.repeat(32) });
    server((method) => (method === 'PUT' ? json({ status: 'refresh' }) : undefined));
    await m.push.syncPush(true);
    expect((await m.watch.getWatchLink())?.broken).toBe(true);
  });

  it('signs up again when the server forgot the subscription', async () => {
    const m = load();
    await subscribed(m);
    m.notifications.getDevicePushTokenAsync.mockResolvedValueOnce({ type: 'ios', data: 'cd'.repeat(32) });
    const { calls } = server((method) => (method === 'PUT' ? new Response(null, { status: 404 }) : undefined));
    await m.push.syncPush(true);
    expect(calls).toEqual([`PUT ${SUBS}/${ID}`, `POST ${SUBS}`]);
    expect(await m.push.hasPushSubscription()).toBe(true);
  });

  it('after a failed quiet sign-up, waits an hour before trying again on its own', async () => {
    const m = load();
    await subscribed(m);
    await m.storage.removeItem('edt_push_sub'); // forgotten (e.g. the server deleted it)
    const { calls } = server((method) => (method === 'POST' ? json({ error: 'busy' }, { status: 429 }) : undefined));
    await m.push.syncPush(true);
    await m.push.syncPush(true);
    expect(calls).toEqual([`POST ${SUBS}`]);

    const now = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(now + 3_600_001);
    try {
      await m.push.syncPush(true);
      expect(calls).toEqual([`POST ${SUBS}`, `POST ${SUBS}`]);
    } finally {
      jest.restoreAllMocks();
    }
  });

  it('a sign-up from Réglages is never held back', async () => {
    const m = load();
    await m.watch.offerWatchLink(-1, HASH);
    const { calls } = server((method) => (method === 'POST' ? json({ error: 'busy' }, { status: 429 }) : undefined));
    await m.push.syncPush(true);
    await expect(m.push.subscribePush()).rejects.toThrow();
    expect(calls).toEqual([`POST ${SUBS}`, `POST ${SUBS}`]);
  });

  it('deletes a subscription left over once instant mode is off', async () => {
    const m = load();
    await subscribed(m);
    const { calls } = server();
    await m.push.syncPush(false);
    expect(calls).toEqual([`DELETE ${SUBS}/${ID}`]);
    expect(await m.push.hasPushSubscription()).toBe(false);
  });
});

describe('unsubscribePush', () => {
  it('deletes on the server, or later when it can’t be reached', async () => {
    const m = load();
    await subscribed(m);
    mockFetch(() => Promise.reject(new TypeError('Network request failed')));
    await m.push.unsubscribePush();
    expect(await m.push.hasPushSubscription()).toBe(false);

    const { calls, fetch } = server();
    await m.push.syncPush(false);
    expect(calls).toEqual([`DELETE ${SUBS}/${ID}`]);
    expect(headersOf(fetch.mock.calls[0][1])).toMatchObject({ authorization: `Bearer ${SECRET}` });
    await m.push.syncPush(false);
    expect(calls).toHaveLength(1); // confirmed: not sent again
  });
});
