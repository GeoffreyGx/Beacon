import { AppState, type AppStateStatus } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule } from '../../../tests/helpers';

// The app config (version / build) and the Beacon server client are mocked; `config` is read when
// the module loads, so each test loads a fresh copy of analytics.ts after setting it.
const config = { version: '1.1.2', ios: { buildNumber: '7' } };
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return config;
    },
  },
}));
jest.mock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn() }));

type Ping = { id: string; version: string; build?: string; platform: string; os: string };

function load() {
  return freshModule(() => {
    const api = require('../beaconApi') as { beaconRequest: jest.Mock };
    const server = { ok: true, deleteStatus: 204, pings: [] as Ping[], deletes: [] as string[] };
    api.beaconRequest.mockImplementation(async (path: string, init: RequestInit, opts?: { read?: (r: Response) => unknown }) => {
      if (path === '/v1/analytics/ping') {
        if (!server.ok) throw new TypeError('Network request failed');
        server.pings.push(JSON.parse(String(init.body)));
        return new Response(null, { status: 204 });
      }
      const id = /^\/v1\/analytics\/installs\/(.+)$/.exec(path)?.[1];
      if (id && init.method === 'DELETE') {
        if (!server.ok) throw new TypeError('Network request failed');
        server.deletes.push(decodeURIComponent(id));
        return opts?.read ? opts.read(new Response(null, { status: server.deleteStatus })) : undefined;
      }
      throw new Error(`unexpected request ${path}`);
    });
    const onboarding = require('../onboarding') as typeof import('../onboarding');
    return { ...(require('../analytics') as typeof import('../analytics')), server, onboarding };
  });
}

/** Mounts useAnalytics() (the root layout) and gives a way to bring the app back to the foreground. */
async function launch(mod: ReturnType<typeof load>) {
  const listeners: ((s: AppStateStatus) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
    listeners.push(fn as (s: AppStateStatus) => void);
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
  const hook = await renderHook(() => mod.useAnalytics());
  await flush(20);
  return {
    foreground: async () => {
      listeners.forEach((l) => l('active'));
      await flush(20);
    },
    unmount: () => hook.unmount(),
  };
}

const setNow = (iso: string) => jest.setSystemTime(new Date(iso));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-11-28T09:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  config.version = '1.1.2';
  config.ios.buildNumber = '7';
  keychain.set('pref_onboarding_done', '1');
});

describe('daily ping', () => {
  it('sends a random install ID, the version, build, platform and OS version on launch', async () => {
    const mod = load();
    await launch(mod);
    expect(mod.server.pings).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
        version: '1.1.2',
        build: '7',
        platform: 'ios',
        os: expect.any(String),
      },
    ]);
  });

  it('pings once a day: not again the same day, again after midnight Paris time', async () => {
    const mod = load();
    const app = await launch(mod);
    setNow('2026-11-28T22:59:00Z'); // 23:59 in Paris
    await app.foreground();
    expect(mod.server.pings).toHaveLength(1);
    setNow('2026-11-28T23:00:00Z'); // 00:00 in Paris, the 29th
    await app.foreground();
    expect(mod.server.pings).toHaveLength(2);
    expect(mod.server.pings[1].id).toBe(mod.server.pings[0].id);
  });

  it('sends nothing before the onboarding is finished, then pings right after it', async () => {
    keychain.delete('pref_onboarding_done');
    const mod = load();
    const app = await launch(mod);
    await app.foreground();
    expect(mod.server.pings).toHaveLength(0);
    expect(keychain.has('analytics_install_id')).toBe(false);
    mod.onboarding.completeOnboarding();
    await flush(20);
    expect(mod.server.pings).toHaveLength(1);
  });

  it('replaces the install ID after 13 months', async () => {
    await launch(load());
    const first = keychain.get('analytics_install_id');
    setNow('2027-12-20T09:00:00Z'); // 12 months and 3 weeks later: same ID
    let mod = load();
    await launch(mod);
    expect(mod.server.pings[0].id).toBe(first);
    setNow('2027-12-28T09:00:00Z'); // 395 days
    mod = load();
    await launch(mod);
    expect(mod.server.pings[0].id).not.toBe(first);
    expect(keychain.get('analytics_install_id')).toBe(mod.server.pings[0].id);
  });

  it('an ID saved by an older version starts its 13 months on the next launch', async () => {
    keychain.set('analytics_install_id', '11111111-1111-4111-8111-111111111111');
    const mod = load();
    await launch(mod);
    expect(mod.server.pings[0].id).toBe('11111111-1111-4111-8111-111111111111');
    expect(Number(keychain.get('analytics_install_id_at'))).toBe(Date.now());
  });

  it('keeps the same install ID across launches', async () => {
    await launch(load());
    setNow('2026-11-29T09:00:00Z');
    const mod = load();
    await launch(mod);
    expect(mod.server.pings).toHaveLength(1);
    expect(keychain.get('analytics_install_id')).toBe(mod.server.pings[0].id);
  });

  it('pings again the same day after an app update (new version or build)', async () => {
    await launch(load());
    config.version = '1.1.3';
    const updated = load();
    await launch(updated);
    expect(updated.server.pings).toEqual([expect.objectContaining({ version: '1.1.3', build: '7' })]);

    config.ios.buildNumber = '8';
    const rebuilt = load();
    await launch(rebuilt);
    expect(rebuilt.server.pings).toEqual([expect.objectContaining({ version: '1.1.3', build: '8' })]);

    const again = load();
    await launch(again);
    expect(again.server.pings).toEqual([]);
  });

  it('retries on the next foreground when the server could not be reached', async () => {
    const mod = load();
    mod.server.ok = false;
    const app = await launch(mod);
    expect(keychain.has('analytics_last_ping')).toBe(false);
    mod.server.ok = true;
    await app.foreground();
    expect(mod.server.pings).toHaveLength(1);
  });

  it('sends nothing when statistics are turned off', async () => {
    keychain.set('pref_analytics', '0');
    const mod = load();
    await launch(mod);
    expect(mod.server.pings).toEqual([]);
  });
});

describe('opting out', () => {
  it('asks the server to delete the install and forgets the ID; opting back in starts a new install', async () => {
    const mod = load();
    await launch(mod);
    const id = mod.server.pings[0].id;

    await mod.setAnalyticsEnabled(false);
    await flush(20);
    expect(mod.server.deletes).toEqual([id]);
    expect(keychain.get('pref_analytics')).toBe('0');
    expect(keychain.has('analytics_install_id')).toBe(false);
    expect(keychain.has('analytics_pending_delete')).toBe(false);

    await mod.setAnalyticsEnabled(true);
    await flush(20);
    expect(mod.server.pings).toHaveLength(2);
    expect(mod.server.pings[1].id).not.toBe(id);
  });

  it('queues the deletion while offline and sends it on a later launch', async () => {
    const mod = load();
    await launch(mod);
    const id = mod.server.pings[0].id;
    mod.server.ok = false;
    await mod.setAnalyticsEnabled(false);
    await flush(20);
    expect(JSON.parse(keychain.get('analytics_pending_delete')!)).toEqual([id]);

    const later = load();
    await launch(later);
    expect(later.server.deletes).toEqual([id]);
    expect(later.server.pings).toEqual([]); // still opted out
    expect(keychain.has('analytics_pending_delete')).toBe(false);
  });

  it('keeps retrying while the server answers with an error, and drops IDs it never accepted (400)', async () => {
    keychain.set('pref_analytics', '0');
    keychain.set('analytics_pending_delete', JSON.stringify(['a', 'b']));
    const mod = load();
    mod.server.deleteStatus = 500;
    const app = await launch(mod);
    expect(JSON.parse(keychain.get('analytics_pending_delete')!)).toEqual(['a', 'b']);
    mod.server.deleteStatus = 400;
    await app.foreground();
    expect(keychain.has('analytics_pending_delete')).toBe(false);
  });

  it('forgetInstallOnServer deletes the install and the queued IDs, and reports the ones that failed', async () => {
    const mod = load();
    await launch(mod);
    const id = mod.server.pings[0].id;
    keychain.set('analytics_pending_delete', JSON.stringify(['old']));
    await expect(mod.forgetInstallOnServer()).resolves.toEqual([]);
    expect(mod.server.deletes.sort()).toEqual([id, 'old'].sort());

    mod.server.ok = false;
    await expect(mod.forgetInstallOnServer()).resolves.toEqual(expect.arrayContaining([id, 'old']));
    await mod.requeueServerDeletes(['x']);
    expect(JSON.parse(keychain.get('analytics_pending_delete')!)).toEqual(['x']);
  });
});

test('useAnalyticsEnabled reads the saved choice (on by default)', async () => {
  const mod = load();
  const { result } = await renderHook(() => mod.useAnalyticsEnabled());
  await flush(10);
  expect(result.current).toBe(true);
});
