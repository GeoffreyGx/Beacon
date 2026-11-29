import { headersOf, json, mockFetch } from '../../../tests/helpers';
import { CAS_SERVICE, createEdtClient, extractTicket, UnauthorizedError } from '../edt-core';

const BASE = 'https://api.test';
const client = () => createEdtClient(BASE, { Origin: 'https://edt.univ-avignon.fr' });

test('extractTicket', () => {
  expect(extractTicket(`${CAS_SERVICE}?ticket=ST-12%2Dab&x=1`)).toBe('ST-12-ab');
  expect(extractTicket(`${CAS_SERVICE}#ticket=ST-1`)).toBeNull();
  expect(extractTicket('https://evil.com/login?ticket=ST-1')).toBeNull();
});

describe('createEdtClient', () => {
  it('exchanges a ticket like the official client', async () => {
    const fetch = mockFetch(() => json({ token: 'tok', user: { uid: 'u', name: 'N' } }));
    await expect(client().exchangeTicket('ST-1')).resolves.toMatchObject({ token: 'tok' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${BASE}/auth/login`);
    expect(headersOf(init)).toMatchObject({ origin: 'https://edt.univ-avignon.fr', token: 'undefined' });
    expect(JSON.parse(String(init?.body))).toEqual({ ticket: 'ST-1', service: 'https://edt.univ-avignon.fr', version: '' });
  });

  it('rejects a login answer without a token', async () => {
    mockFetch(() => json({ error: 'nope' }));
    await expect(client().exchangeTicket('ST-1')).rejects.toThrow('No token');
  });

  it('sends the token and unwraps results', async () => {
    const fetch = mockFetch(() => json({ results: [{ letter: 'A', names: [] }] }));
    await expect(client().getSalles('tok')).resolves.toEqual([{ letter: 'A', names: [] }]);
    expect(headersOf(fetch.mock.calls[0][1])).toMatchObject({ token: 'tok' });
  });

  it('encodes room codes in the URL', async () => {
    const fetch = mockFetch(() => json({ results: [] }));
    await client().getRoomEvents('tok', 'S 2/A');
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/events_salle/S%202%2FA`);
  });

  it('throws UnauthorizedError on 401 / 403', async () => {
    mockFetch(() => new Response('', { status: 403 }));
    const err = await client()
      .getFavoris('tok')
      .catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedError);
    expect(err.status).toBe(403);
  });

  it("reports the HTML error page's title", async () => {
    mockFetch(() => new Response('<html><title>500 Internal Server Error</title></html>', { status: 500 }));
    await expect(client().getPersonalEvents('tok')).rejects.toThrow('Personal events failed (500): 500 Internal Server Error');
  });

  it('reports a non-JSON answer', async () => {
    mockFetch(() => new Response('<html>maintenance</html>'));
    await expect(client().getFavoriEvents('tok', 3)).rejects.toThrow('non-JSON');
  });

  it('isTokenValid: only 401 / 403 mean logged out', async () => {
    mockFetch(() => new Response('', { status: 401 }));
    await expect(client().isTokenValid('tok')).resolves.toBe(false);
    mockFetch(() => new Response('', { status: 500 }));
    await expect(client().isTokenValid('tok')).resolves.toBe(true);
    mockFetch(() => Promise.reject(new TypeError('Network request failed')));
    await expect(client().isTokenValid('tok')).resolves.toBe(true);
  });
});
