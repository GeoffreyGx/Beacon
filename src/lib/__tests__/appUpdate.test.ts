import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { File } from 'expo-file-system';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule, json, mockFetch, sha256Hex } from '../../../tests/helpers';

const config = { version: '1.1.2', android: { versionCode: 40 as number | undefined } };
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return config;
    },
  },
}));

const APK = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]);
const SHA = sha256Hex(APK);
const DL = 'https://github.com/GeoffreyGx/Beacon/releases/download/v1.2.0/Beacon-v1.2.0.apk';
const release = (extra: object = {}, asset: object = {}) => ({
  tag_name: 'v1.2.0',
  body: '## Changes\n- feat: x\n\nBeacon 1.2.0 (Android versionCode 41)',
  draft: false,
  prerelease: false,
  assets: [
    { name: 'Beacon-v1.2.0.apk', size: APK.length, browser_download_url: DL, digest: `sha256:${SHA.toUpperCase()}`, ...asset },
  ],
  ...extra,
});

/**
 * A fresh appUpdate module, as in a CI-built Android release (`android`, `__DEV__` false, a versionCode)
 * unless `dev` is set. The installer is File#preview; downloads go through File.downloadFileAsync.
 */
function load({ dev = false }: { dev?: boolean } = {}) {
  const g = globalThis as unknown as { __DEV__: boolean };
  const prevDev = g.__DEV__;
  g.__DEV__ = dev;
  try {
    return freshModule(
      () => {
        const fs = require('expo-file-system') as { File: typeof File & { downloadFileAsync: jest.Mock } };
        const download = fs.File.downloadFileAsync.mockImplementation(
          async (_url: string, dest: File, opts: { onProgress?: (p: object) => void }) => {
            opts.onProgress?.({ bytesWritten: APK.length / 2, totalBytes: APK.length });
            await dest.write(APK);
            opts.onProgress?.({ bytesWritten: APK.length, totalBytes: APK.length });
            return dest;
          },
        );
        const preview = jest
          .spyOn(fs.File.prototype as unknown as { preview: () => Promise<void> }, 'preview')
          .mockResolvedValue();
        return { ...(require('../appUpdate') as typeof import('../appUpdate')), download, preview };
      },
      { platform: 'android' },
    );
  } finally {
    g.__DEV__ = prevDev;
  }
}

const status = async (mod: ReturnType<typeof load>) => (await renderHook(() => mod.useUpdateStatus())).result.current;

beforeEach(() => {
  config.android.versionCode = 40;
  jest.useFakeTimers({ now: new Date('2026-11-28T09:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
});

describe('checkForUpdate', () => {
  it('finds a newer versionCode in the latest release notes', async () => {
    const mod = load();
    const fetch = mockFetch(() => json(release()));
    await expect(mod.checkForUpdate()).resolves.toEqual({
      version: '1.2.0',
      code: 41,
      url: DL,
      size: APK.length,
      sha256: SHA,
      name: 'Beacon-v1.2.0.apk',
    });
    expect(fetch.mock.calls[0][0]).toBe('https://api.github.com/repos/GeoffreyGx/Beacon/releases/latest');
    expect((await status(mod)).kind).toBe('available');
  });

  it('is up to date with the same or an older versionCode', async () => {
    config.android.versionCode = 41;
    const mod = load();
    mockFetch(() => json(release()));
    await expect(mod.checkForUpdate()).resolves.toBeNull();
    expect((await status(mod)).kind).toBe('upToDate');
  });

  it.each([
    ['a draft', release({ draft: true })],
    ['a prerelease', release({ prerelease: true })],
    ['no versionCode in the notes', release({ body: 'Beacon 1.2.0' })],
    ['no APK asset', release({ assets: [{ name: 'notes.txt', browser_download_url: DL }] })],
    ['an APK hosted elsewhere', release({}, { browser_download_url: 'https://evil.com/Beacon.apk' })],
    ['an http download', release({}, { browser_download_url: DL.replace('https', 'http') })],
  ])('ignores %s', async (_, body) => {
    const mod = load();
    mockFetch(() => json(body));
    await expect(mod.checkForUpdate()).resolves.toBeNull();
  });

  it('reports network errors in the status', async () => {
    const mod = load();
    mockFetch(() => new Response('', { status: 403 }));
    await expect(mod.checkForUpdate()).resolves.toBeNull();
    expect((await status(mod)).kind).toBe('error');
  });
});

describe('installUpdate', () => {
  it('downloads the APK, checks it against GitHub’s digest and opens the installer', async () => {
    const mod = load();
    mockFetch(() => json(release()));
    const rel = (await mod.checkForUpdate())!;
    await mod.installUpdate(rel);
    expect(mod.download).toHaveBeenCalledTimes(1);
    expect(mod.preview).toHaveBeenCalledWith({ mimeType: 'application/vnd.android.package-archive' });
    expect((await status(mod)).kind).toBe('available'); // the user can cancel the installer and retry
  });

  it('refuses an APK whose digest does not match, and deletes it', async () => {
    const mod = load();
    mockFetch(() => json(release({}, { digest: `sha256:${'0'.repeat(64)}` })));
    const rel = (await mod.checkForUpdate())!;
    await mod.installUpdate(rel);
    expect(mod.preview).not.toHaveBeenCalled();
    expect((await status(mod)).kind).toBe('error');
    expect(new File('file:///cache/updates/Beacon-v1.2.0.apk').exists).toBe(false);
  });

  it('reuses an APK already downloaded and verified', async () => {
    const mod = load();
    mockFetch(() => json(release()));
    const rel = (await mod.checkForUpdate())!;
    await mod.installUpdate(rel);
    await mod.installUpdate(rel);
    expect(mod.download).toHaveBeenCalledTimes(1);
    expect(mod.preview).toHaveBeenCalledTimes(2);
  });

  it('waits for the foreground to open the installer (Android blocks it from the background)', async () => {
    const mod = load();
    mockFetch(() => json(release()));
    const rel = (await mod.checkForUpdate())!;
    Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
    await mod.installUpdate(rel);
    expect(mod.preview).not.toHaveBeenCalled();
    expect((await status(mod)).kind).toBe('ready');
  });
});

describe('automatic check (useAutoUpdate)', () => {
  async function launch(mod: ReturnType<typeof load>) {
    const listeners: ((s: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_, fn) => {
      listeners.push(fn as (s: AppStateStatus) => void);
      return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
    });
    const banner = await renderHook(() => {
      mod.useAutoUpdate();
      return mod.useUpdateBanner();
    });
    await act(() => flush(30));
    return {
      banner,
      foreground: () =>
        act(async () => {
          listeners.forEach((l) => l('active'));
          await flush(30);
        }),
    };
  }

  it('checks once a day and shows the banner for a newer release', async () => {
    const mod = load();
    const fetch = mockFetch(() => json(release()));
    const app = await launch(mod);
    expect(app.banner.result.current?.release.code).toBe(41);
    await app.foreground();
    expect(fetch).toHaveBeenCalledTimes(1);
    jest.setSystemTime(new Date('2026-11-29T09:00:00Z'));
    await app.foreground();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('"Later" hides the banner', async () => {
    const mod = load();
    mockFetch(() => json(release()));
    const app = await launch(mod);
    await act(() => mod.dismissUpdateBanner());
    expect(app.banner.result.current).toBeNull();
  });

  it('retries on the next foreground after a network error', async () => {
    const mod = load();
    const fetch = mockFetch(() => Promise.reject(new TypeError('offline')));
    const app = await launch(mod);
    expect(keychain.has('update_last_check')).toBe(false);
    fetch.mockImplementation(() => Promise.resolve(json(release())));
    await app.foreground();
    expect(app.banner.result.current?.release.code).toBe(41);
  });

  it('respects the switch in Réglages', async () => {
    keychain.set('pref_auto_update', '0');
    const mod = load();
    const fetch = mockFetch(() => json(release()));
    await launch(mod);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is off in development builds and in local builds without a CI versionCode', async () => {
    const fetch = mockFetch(() => json(release()));
    await launch(load({ dev: true }));
    config.android.versionCode = undefined;
    await launch(load());
    expect(fetch).not.toHaveBeenCalled();
  });
});
