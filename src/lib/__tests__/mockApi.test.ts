import { Linking } from 'react-native';
import type { ShouldStartLoadRequest, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes';
import { __store as keychain } from 'expo-secure-store';
import mockoon from '../../../tests/mock-api/beacon.mockoon.json';
import { headersOf, json, mockFetch } from '../../../tests/helpers';
import { casTicket } from '../casLogin';
import { CAS_LOGIN_URL, edt } from '../edt';
import { fetchMobileCardWithTicket } from '../mobileCard';
import {
  apiUrl,
  isMockUrl,
  loadMockApi,
  MOCK_PREFIXES,
  mockApiUrl,
  normalizeMockUrl,
  pageHost,
  probeMockApi,
  setMockApi,
} from '../mockApi';
import { allowOnly, trustedMessage } from '../webview';

const MOCK = 'http://192.168.1.10:3001';

afterEach(() => setMockApi(null));

test('normalizeMockUrl: an http(s) origin only', () => {
  expect(normalizeMockUrl(' http://192.168.1.10:3001/ ')).toBe(MOCK);
  expect(normalizeMockUrl('https://mock.example.test')).toBe('https://mock.example.test');
  expect(normalizeMockUrl('HTTP://Localhost:3001')).toBe('http://localhost:3001');
  for (const bad of ['192.168.1.10:3001', 'ftp://host', 'http://host/path', 'http://host/?a=1', 'http://u:p@host', 'http://', ''])
    expect(normalizeMockUrl(bad)).toBeNull();
});

describe('apiUrl', () => {
  it('returns the real URL while the mock is off', () => {
    expect(apiUrl('https://edt-api.univ-avignon.fr/api/salles')).toBe('https://edt-api.univ-avignon.fr/api/salles');
  });

  it('maps the mocked hosts to their prefix, keeping path and query', async () => {
    await setMockApi(MOCK);
    expect(apiUrl('https://edt-api.univ-avignon.fr/api/events_salle/S%202')).toBe(`${MOCK}/edt-api/api/events_salle/S%202`);
    expect(apiUrl(CAS_LOGIN_URL)).toBe(`${MOCK}/cas/cas/login?service=https%3A%2F%2Fedt.univ-avignon.fr%2Flogin`);
    expect(apiUrl('https://backend-mobile.univ-avignon.fr/casauth?ticket=ST-1')).toBe(
      `${MOCK}/backend-mobile/casauth?ticket=ST-1`,
    );
    expect(apiUrl('https://mon-espace.izly.fr/')).toBe(`${MOCK}/izly/`);
    expect(apiUrl('https://mon-espace.izly.fr')).toBe(`${MOCK}/izly/`);
    expect(apiUrl('https://MON-ESPACE.IZLY.FR/Home/Logon?ReturnUrl=%2f')).toBe(`${MOCK}/izly/Home/Logon?ReturnUrl=%2f`);
  });

  it('leaves every other service alone', async () => {
    await setMockApi(MOCK);
    for (const url of [
      'https://edt.univ-avignon.fr/login?ticket=ST-1', // the CAS service: intercepted, never requested
      'https://ent.univ-avignon.fr/uPortal/Login',
      'https://restos.lescrous.fr/api/ecran/13-31-9',
      'https://api.github.com/repos/GeoffreyGx/Beacon/releases/latest',
      'https://edt-api.univ-avignon.fr.evil.com/api/salles',
      'http://edt-api.univ-avignon.fr/api/salles',
    ])
      expect(apiUrl(url)).toBe(url);
  });
});

test('the setting is saved and read back; turning it off restores the real services', async () => {
  await setMockApi(`${MOCK}/`);
  expect(keychain.get('pref_mock_api_url')).toBe(MOCK);
  await setMockApi(null);
  expect(mockApiUrl()).toBeNull();
  keychain.set('pref_mock_api_url', MOCK);
  await loadMockApi();
  expect(mockApiUrl()).toBe(MOCK);
});

test('the app and the Mockoon environment use the same prefixes', () => {
  const info = mockoon.routes.find((r) => r.endpoint === 'beacon-mock')!;
  expect(JSON.parse(info.responses[0].body).prefixes).toEqual(MOCK_PREFIXES);
  const prefixes = new Set(Object.values(MOCK_PREFIXES));
  for (const route of mockoon.routes) expect(['beacon-mock', ...prefixes]).toContain(route.endpoint.split('/')[0]);
});

test('every university and Izly endpoint the app calls exists in the mock', () => {
  const routes = new Set(mockoon.routes.map((r) => `${r.method.toUpperCase()} /${r.endpoint}`));
  for (const endpoint of [
    'GET /cas/cas/login',
    'POST /cas/cas/login',
    'POST /edt-api/api/auth/login',
    'GET /edt-api/api/users/favoris',
    'GET /edt-api/api/salles',
    'GET /edt-api/api/events_salle/:code',
    'GET /edt-api/api/events_favori/:id',
    'GET /edt-api/api/events_perso',
    'GET /edt-api/api/exportAgenda/tdoption/:hash',
    'GET /backend-mobile/casauth',
    'POST /backend-mobile/api/card',
    'GET /izly/Home/Logon',
    'POST /izly/Home/Logon',
    'GET /izly',
    'GET /izly/Home/GetTopups',
    'GET /izly/Home/GetPayments',
    'GET /izly/Home/GetBankAccountTransfers',
    'GET /izly/Home/GetCounters',
    'POST /izly/Home/CreateQrCodeImg',
  ])
    expect(routes).toContain(endpoint);
});

describe('the clients use the mock when it is on', () => {
  beforeEach(() => setMockApi(MOCK));

  it('timetable API', async () => {
    const fetch = mockFetch(() => json({ results: [] }));
    await edt.getSalles('tok');
    expect(fetch.mock.calls[0][0]).toBe(`${MOCK}/edt-api/api/salles`);
    expect(headersOf(fetch.mock.calls[0][1]).token).toBe('tok');
  });

  it('CAS: the ticket still comes back for the real service', async () => {
    const service = 'https://edt.univ-avignon.fr/login';
    const fetch = mockFetch((url, init) =>
      init.method === 'POST'
        ? new Response(null, { status: 302, headers: { Location: `${service}?ticket=ST-MOCK-1` } })
        : new Response('<input name="execution" value="e1"/>'),
    );
    await expect(casTicket(service, 'u', 'p')).resolves.toBe('ST-MOCK-1');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${MOCK}/cas/cas/login?service=${encodeURIComponent(service)}`,
      `${MOCK}/cas/cas/login?service=${encodeURIComponent(service)}`,
    ]);
  });

  it('student card backend', async () => {
    const fetch = mockFetch(() => new Response('', { status: 500 }));
    await expect(fetchMobileCardWithTicket('ST-1')).rejects.toThrow();
    expect(fetch.mock.calls[0][0]).toBe(`${MOCK}/backend-mobile/casauth?ticket=ST-1`);
  });

  it('Izly', async () => {
    const { izlySignIn } = require('../izly') as typeof import('../izly');
    const fetch = mockFetch(() => new Response('<form></form>'));
    await expect(izlySignIn({ username: 'u', password: '123456' })).rejects.toThrow();
    expect(fetch.mock.calls[0][0]).toBe(`${MOCK}/izly/Home/Logon?ReturnUrl=%2f`);
  });
});

describe('WebView guards', () => {
  const req = (url: string) => ({ url, isTopFrame: true }) as ShouldStartLoadRequest;
  const msg = (url: string, data: object) => ({ nativeEvent: { url, data: JSON.stringify(data) } }) as WebViewMessageEvent;

  it('accept the mock pages (http) only while it is on', async () => {
    jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined); // the real services: other links open in the browser
    expect(allowOnly(req(`${MOCK}/cas/cas/login`), ['cas.univ-avignon.fr'])).toBe(false);
    await setMockApi(MOCK);
    expect(allowOnly(req(`${MOCK}/cas/cas/login`), ['cas.univ-avignon.fr'])).toBe(true);
    expect(isMockUrl(`${MOCK}0/x`)).toBe(false); // another port
    expect(pageHost(CAS_LOGIN_URL)).toBe('192.168.1.10');
  });

  it('trust messages from the mock pages, still with the nonce', async () => {
    await setMockApi(MOCK);
    expect(trustedMessage(msg(`${MOCK}/cas/cas/login`, { nonce: 'n', a: 1 }), ['cas.univ-avignon.fr'], 'n')).toEqual({
      nonce: 'n',
      a: 1,
    });
    expect(trustedMessage(msg(`${MOCK}/cas/cas/login`, { nonce: 'x' }), ['cas.univ-avignon.fr'], 'n')).toBeNull();
    expect(trustedMessage(msg('http://192.168.1.10:9999/', { nonce: 'n' }), ['cas.univ-avignon.fr'], 'n')).toBeNull();
  });
});

test('probeMockApi checks that the address is the Beacon mock', async () => {
  mockFetch(() => json({ name: 'Beacon mock API', version: 1 }));
  await expect(probeMockApi(MOCK)).resolves.toBeNull();
  mockFetch(() => json({ name: 'Something else' }));
  await expect(probeMockApi(MOCK)).resolves.toBe('not the Beacon mock');
  mockFetch(() => new Response('', { status: 404 }));
  await expect(probeMockApi(MOCK)).resolves.toBe('HTTP 404');
  mockFetch(() => Promise.reject(new TypeError('Network request failed')));
  await expect(probeMockApi(MOCK)).resolves.toBe('Network request failed');
});
