import { renderHook } from '@testing-library/react-native';
import { File, Paths } from 'expo-file-system';
import { flush, freshModule } from '../../../tests/helpers';

jest.mock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn() }));

const POLICY = '# Politique de confidentialité\n\nRien n’est collecté.';
const cached = () => new File(Paths.document, 'legal', 'privacy.md');

/** A fake Beacon server answering GET /v1/legal/privacy, and the requests it got. */
function load() {
  return freshModule(() => {
    const api = require('../beaconApi') as { beaconRequest: jest.Mock };
    const server = {
      body: POLICY,
      status: 200,
      contentType: 'text/markdown; charset=utf-8',
      down: false,
      requests: [] as { path: string; init: RequestInit }[],
    };
    api.beaconRequest.mockImplementation(async (path: string, init: RequestInit, opts: { read: (r: Response) => unknown }) => {
      server.requests.push({ path, init });
      if (server.down) throw new TypeError('Network request failed');
      return opts.read(new Response(server.body, { status: server.status, headers: { 'Content-Type': server.contentType } }));
    });
    return { ...(require('../legal') as typeof import('../legal')), server };
  });
}

describe('privacy policy', () => {
  it('downloads the policy from /v1/legal/privacy and caches it', async () => {
    const mod = load();
    const { result } = await renderHook(() => mod.usePrivacyPolicy());
    await flush();
    expect(mod.server.requests.map((r) => r.path)).toEqual(['/v1/legal/privacy']);
    expect(mod.server.requests[0].init).toEqual({ headers: { Accept: 'text/markdown, text/plain;q=0.9' } });
    expect(result.current).toEqual({ text: POLICY, loading: false, error: false });
    expect(await cached().text()).toBe(POLICY);
  });

  it('shows the cached copy offline and flags the error', async () => {
    await load().refreshPrivacyPolicy();
    const mod = load();
    mod.server.down = true;
    const { result } = await renderHook(() => mod.usePrivacyPolicy());
    await flush();
    expect(result.current).toEqual({ text: POLICY, loading: false, error: true });
  });

  it('has no text and an error when offline without a cache', async () => {
    const mod = load();
    mod.server.down = true;
    await mod.refreshPrivacyPolicy();
    const { result } = await renderHook(() => mod.usePrivacyPolicy());
    await flush();
    expect(result.current.text).toBeNull();
    expect(result.current.error).toBe(true);
  });

  it.each([
    ['an HTTP error', { status: 404 }],
    ['an HTML page (captive portal)', { contentType: 'text/html', body: '<!doctype html><p>Login</p>' }],
    ['HTML sent as text/plain', { contentType: 'text/plain', body: '  <html><body>Wi-Fi</body></html>' }],
    ['JSON', { contentType: 'application/json', body: '{"error":"x"}' }],
    ['an empty body', { body: '  \n' }],
    ['a huge body', { body: 'x'.repeat(300 * 1024) }],
  ])('keeps the previous copy on %s', async (_, answer) => {
    await load().refreshPrivacyPolicy();
    const mod = load();
    Object.assign(mod.server, answer);
    await mod.refreshPrivacyPolicy();
    const { result } = await renderHook(() => mod.usePrivacyPolicy());
    await flush();
    expect(result.current.text).toBe(POLICY);
    expect(result.current.error).toBe(true);
    expect(await cached().text()).toBe(POLICY);
  });

  it('replaces the cache with a newer version and accepts text/plain', async () => {
    await load().refreshPrivacyPolicy();
    const mod = load();
    Object.assign(mod.server, { body: '# v2', contentType: 'text/plain' });
    await mod.refreshPrivacyPolicy();
    expect(await cached().text()).toBe('# v2');
  });

  it('shares one request between concurrent refreshes', async () => {
    const mod = load();
    await Promise.all([mod.refreshPrivacyPolicy(), mod.refreshPrivacyPolicy()]);
    expect(mod.server.requests).toHaveLength(1);
  });

  it('does nothing without a Beacon server', async () => {
    jest.resetModules();
    jest.doMock('../beaconApi', () => ({ beaconApiAvailable: false, beaconRequest: jest.fn() }));
    const mod = require('../legal') as typeof import('../legal');
    const api = require('../beaconApi') as { beaconRequest: jest.Mock };
    expect(mod.privacyPolicyAvailable).toBe(false);
    await mod.refreshPrivacyPolicy();
    expect(api.beaconRequest).not.toHaveBeenCalled();
    // Back to the server-available mock for the other tests.
    jest.doMock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn() }));
  });
});

describe('isPolicyText', () => {
  it('rejects empty bodies and HTML / XML documents', () => {
    const { isPolicyText } = load();
    expect(isPolicyText('# Policy')).toBe(true);
    expect(isPolicyText('Some <b>inline</b> html in text')).toBe(true);
    expect(isPolicyText('')).toBe(false);
    expect(isPolicyText('<!DOCTYPE html>')).toBe(false);
    expect(isPolicyText('<html>')).toBe(false);
    expect(isPolicyText('<?xml version="1.0"?>')).toBe(false);
  });
});
