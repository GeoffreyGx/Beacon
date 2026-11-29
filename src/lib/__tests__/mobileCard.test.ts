import { base64, headersOf, json, mockFetch, utf8 } from '../../../tests/helpers';
import { extractMobileTicket, fetchMobileCard, fetchMobileCardWithTicket, MOBILE_SERVICE } from '../mobileCard';

const b64 = (bytes: number[]) => base64(bytes);
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...utf8('RIFF'), 0, 0, 0, 0, ...utf8('WEBP')];

const backend = (
  card: object,
  auth: Response = new Response(null, { status: 302, headers: { 'Set-Cookie': 'jwt=J.W.T; Path=/' } }),
) => mockFetch((url) => (url.startsWith(`${MOBILE_SERVICE}?`) ? auth : json(card)));

test('extractMobileTicket', () => {
  expect(extractMobileTicket(`${MOBILE_SERVICE}?ticket=ST-1-x`)).toBe('ST-1-x');
  expect(extractMobileTicket(`${MOBILE_SERVICE}/other?ticket=ST-1`)).toBeNull();
  expect(extractMobileTicket('https://cas.univ-avignon.fr/cas/login?ticket=ST-1')).toBeNull();
});

describe('fetchMobileCardWithTicket', () => {
  it('redeems the ticket, then fetches the card with the JWT header only', async () => {
    const fetch = backend({ error: 0, card: `data:image/png;base64,${b64(PNG)}`, barCode: b64(JPEG), hasPatch: true });
    const card = await fetchMobileCardWithTicket('ST-1');
    expect([...card.card]).toEqual(PNG);
    expect([...card.barcode]).toEqual(JPEG);
    expect(card.hasPatch).toBe(true);

    expect(fetch.mock.calls[0][0]).toBe(`${MOBILE_SERVICE}?ticket=ST-1`);
    const [cardUrl, cardInit] = fetch.mock.calls[1];
    expect(cardUrl).toBe('https://backend-mobile.univ-avignon.fr/api/card');
    expect(cardInit).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(headersOf(cardInit)).toMatchObject({ 'x-jwt': 'J.W.T' });
    expect(headersOf(cardInit).cookie).toBeUndefined();
  });

  it('accepts WebP images', async () => {
    backend({ error: 0, card: b64(WEBP), barCode: b64(PNG) });
    await expect(fetchMobileCardWithTicket('ST-1')).resolves.toMatchObject({ hasPatch: false });
  });

  it('fails without the jwt cookie', async () => {
    backend({}, new Response('expired', { status: 200 }));
    await expect(fetchMobileCardWithTicket('ST-1')).rejects.toThrow('casauth: not signed in (HTTP 200)');
  });

  it.each([
    [{ error: 1 }, 'card: error 1'],
    [{ error: 0, barCode: b64(PNG) }, 'card: no card'],
    [{ error: 0, card: '!!!not base64', barCode: b64(PNG) }, 'card: card is not base64'],
    [{ error: 0, card: b64([...utf8('<html>login page')]), barCode: b64(PNG) }, 'card: card is not an image'],
  ])('rejects a bad card answer %j', async (body, message) => {
    backend(body);
    await expect(fetchMobileCardWithTicket('ST-1')).rejects.toThrow(message);
  });

  it('reports HTTP and network errors with the step', async () => {
    mockFetch((url) =>
      url.startsWith(`${MOBILE_SERVICE}?`)
        ? new Response(null, { headers: { 'Set-Cookie': 'jwt=x' } })
        : new Response('', { status: 500 }),
    );
    await expect(fetchMobileCardWithTicket('ST-1')).rejects.toThrow('card: HTTP 500');
    mockFetch(() => Promise.reject(new TypeError('Network request failed')));
    await expect(fetchMobileCardWithTicket('ST-1')).rejects.toThrow('casauth: Network request failed');
  });

  it('times out instead of hanging', async () => {
    jest.useFakeTimers();
    mockFetch(
      (url, init) =>
        new Promise((_, reject) =>
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
        ),
    );
    const done = fetchMobileCardWithTicket('ST-1');
    const assertion = expect(done).rejects.toThrow('casauth: timeout');
    await jest.advanceTimersByTimeAsync(20_000);
    await assertion;
  });
});

test('fetchMobileCard gets a CAS ticket for the backend service with the saved credentials', async () => {
  const form = '<input name="execution" value="e1"/>';
  const fetch = mockFetch((url, init) => {
    if (url.startsWith('https://cas.univ-avignon.fr'))
      return init.method === 'POST'
        ? new Response(null, { status: 302, headers: { Location: `${MOBILE_SERVICE}?ticket=ST-9` } })
        : new Response(form);
    if (url.startsWith(`${MOBILE_SERVICE}?`)) return new Response(null, { headers: { 'Set-Cookie': 'jwt=j' } });
    return json({ error: 0, card: b64(PNG), barCode: b64(PNG) });
  });
  await fetchMobileCard({ username: 'u', password: 'p' });
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    `https://cas.univ-avignon.fr/cas/login?service=${encodeURIComponent(MOBILE_SERVICE)}`,
    `https://cas.univ-avignon.fr/cas/login?service=${encodeURIComponent(MOBILE_SERVICE)}`,
    `${MOBILE_SERVICE}?ticket=ST-9`,
    'https://backend-mobile.univ-avignon.fr/api/card',
  ]);
});
