import { renderHook } from '@testing-library/react-native';
import { __files as disk, File, Paths } from 'expo-file-system';
import { flush, freshModule, sha256Hex, utf8 } from '../../../tests/helpers';

jest.mock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn() }));

type Files = Record<string, string>;
const sha = (s: string) => sha256Hex(s);
const manifestOf = (files: Files, extra: object = {}) => ({
  schema: 1,
  revision: 'r1',
  generatedAt: '2026-11-28T00:00:00Z',
  meta: { minVersion: '1.0.0' },
  files: Object.fromEntries(
    Object.entries(files).map(([name, body]) => [
      name,
      {
        url: `https://beacon.test/v1/content/files/${name}?v=${sha(body)}`,
        sha256: sha(body),
        size: utf8(body).length,
        contentType: 'application/json',
        updatedAt: '',
      },
    ]),
  ),
  ...extra,
});

/** A fake Beacon server: `files` it serves, its manifest, and the requests it got. */
function load() {
  return freshModule(() => {
    const api = require('../beaconApi') as { beaconRequest: jest.Mock };
    const server = {
      files: {} as Files,
      manifest: null as object | null,
      etag: '"e1"',
      down: false,
      /** Body served instead of a file (captive portal…). */
      corrupt: null as string | null,
      requests: [] as { path: string; headers: Record<string, string> }[],
    };
    api.beaconRequest.mockImplementation(async (path: string, init: RequestInit, opts: { read: (r: Response) => unknown }) => {
      server.requests.push({ path, headers: (init.headers ?? {}) as Record<string, string> });
      if (server.down) throw new TypeError('Network request failed');
      if (path === '/v1/content/manifest.json') {
        const inm = (init.headers as Record<string, string>)?.['If-None-Match'];
        if (inm && inm === server.etag) return opts.read(new Response(null, { status: 304 }));
        return opts.read(
          new Response(JSON.stringify(server.manifest ?? manifestOf(server.files)), { headers: { ETag: server.etag } }),
        );
      }
      const name = /\/files\/([^?]+)/.exec(path)?.[1] ?? '';
      const body = server.corrupt ?? server.files[name];
      return opts.read(body === undefined ? new Response('', { status: 404 }) : new Response(body));
    });
    return { ...(require('../content') as typeof import('../content')), server };
  });
}
const local = (name: string) => new File(Paths.document, 'content', name);
const downloads = (mod: ReturnType<typeof load>) => mod.server.requests.filter((r) => r.path.includes('/files/')).length;

test('downloads the files of the manifest and reads them back', async () => {
  const mod = load();
  mod.server.files = { 'alert-a.json': '{"x":1}', 'notes.txt': 'hello' };
  const manifest = await mod.syncContent();
  expect(Object.keys(manifest!.files).sort()).toEqual(['alert-a.json', 'notes.txt']);
  await expect(mod.readContentJson('alert-a.json')).resolves.toEqual({ x: 1 });
  await expect(mod.readContentText('notes.txt')).resolves.toBe('hello');
  expect(mod.contentUri('notes.txt')).toBe('file:///document/content/notes.txt');
  await expect(mod.readContentText('missing.txt')).resolves.toBeNull();
});

test('only downloads files whose sha256 changed, and uses If-None-Match', async () => {
  const mod = load();
  mod.server.files = { 'a.json': '1', 'b.json': '2' };
  await mod.syncContent();
  expect(downloads(mod)).toBe(2);

  await mod.syncContent(); // 304
  expect(mod.server.requests.at(-1)?.headers['If-None-Match']).toBe('"e1"');
  expect(downloads(mod)).toBe(2);

  mod.server.files = { 'a.json': '1', 'b.json': '22' };
  mod.server.etag = '"e2"';
  await mod.syncContent();
  expect(downloads(mod)).toBe(3);
  await expect(mod.readContentText('b.json')).resolves.toBe('22');
});

test('deletes files removed from the manifest and leftover .part files', async () => {
  const mod = load();
  mod.server.files = { 'a.json': '1', 'b.json': '2' };
  await mod.syncContent();
  await new File(Paths.document, 'content', '.c.json.part').write('half');
  mod.server.files = { 'a.json': '1' };
  mod.server.etag = '"e2"';
  await mod.syncContent();
  expect([...disk.keys()].filter((k) => k.includes('/content/')).sort()).toEqual(['file:///document/content/a.json']);
});

test('never caches a body that is not the file the manifest describes', async () => {
  const mod = load();
  mod.server.files = { 'a.json': '{"ok":true}' };
  mod.server.corrupt = '<html>Wi-Fi login</html>';
  await expect(mod.syncContent()).resolves.toBeNull(); // nothing cached yet
  expect(local('a.json').exists).toBe(false);
  mod.server.corrupt = null;
  await mod.syncContent(); // the manifest was not saved: everything is retried
  expect(local('a.json').exists).toBe(true);
});

test('keeps the previous content when offline, or when the manifest is invalid or too new', async () => {
  const mod = load();
  mod.server.files = { 'a.json': '1' };
  const first = await mod.syncContent();
  mod.server.down = true;
  await expect(mod.syncContent()).resolves.toEqual(first);
  mod.server.down = false;
  mod.server.etag = '"e2"';
  mod.server.manifest = { nope: true };
  await expect(mod.syncContent()).resolves.toEqual(first);
  mod.server.manifest = manifestOf({ 'z.json': '9' }, { schema: 2 });
  await expect(mod.syncContent()).resolves.toEqual(first);
  await expect(mod.readContentText('a.json')).resolves.toBe('1');
});

test('ignores file names that could escape the content folder', async () => {
  const mod = load();
  mod.server.manifest = manifestOf({ '../evil.json': 'x', 'ok.json': 'y' });
  await mod.syncContent();
  expect([...disk.keys()].some((k) => k.includes('evil'))).toBe(false);
  await expect(mod.readContentText('../evil.json')).resolves.toBeNull();
  expect(mod.contentUri('../evil.json')).toBeNull();
});

test('useContentMeta returns the cached manifest meta; clearContent removes everything', async () => {
  const mod = load();
  mod.server.files = { 'a.json': '1' };
  await mod.syncContent();
  const fresh = load();
  const { result } = await renderHook(() => fresh.useContentMeta());
  await flush(10);
  expect(result.current).toEqual({ minVersion: '1.0.0' });
  fresh.clearContent();
  expect([...disk.keys()]).toEqual([]);
});
