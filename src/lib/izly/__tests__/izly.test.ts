import { renderHook } from '@testing-library/react-native';
import { __files as disk } from 'expo-file-system';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule, headersOf, mockFetch } from '../../../../tests/helpers';

const ORIGIN = 'https://mon-espace.izly.fr';
const CREDS = { username: 'jdupont@etu.fr', password: '123456' };
const HOME = '<p class="balance-heading-date">Solde au 28/11/2026 à 09:00</p><p id="balance">+12,30<sup>€</sup></p>';
const op = (date: string, amount: string) =>
  `<li class="list-group-item"><span class="oeration-date">${date}</span><span class="operation-type">Paiement</span><span class="operation-amount">${amount}</span><span class="badge badge-success">Succès</span></li>`;

/**
 * A fake mon-espace.izly.fr: the logon form, `.ASPXAUTH` sessions it can expire, and the pages the app reads.
 * `logins` counts form submissions (Izly blocks the account after a few wrong codes).
 */
function izlyServer() {
  const server = {
    code: CREDS.password,
    session: 1,
    logins: 0,
    /** Answer pages with 200 but without the signed-in content (Izly after a long idle time). */
    blankPages: false,
    qr: [] as string[],
  };
  const fetch = mockFetch((url, init) => {
    const path = url.slice(ORIGIN.length);
    const cookie = headersOf(init).cookie ?? '';
    const auth = /\.ASPXAUTH=([^;]+)/.exec(cookie)?.[1];
    if (path.startsWith('/Home/Logon')) {
      if (init.method !== 'POST')
        return new Response('<form><input name="__RequestVerificationToken" type="hidden" value="tok&amp;1"/></form>', {
          headers: { 'Set-Cookie': '__RequestVerificationToken_L2=anti; path=/' },
        });
      server.logins++;
      const form = new URLSearchParams(String(init.body));
      expect(form.get('__RequestVerificationToken')).toBe('tok&1');
      expect(cookie).toContain('__RequestVerificationToken_L2=anti');
      if (form.get('Password') !== server.code) return new Response('<form>Identifiant ou code incorrect</form>');
      server.session++;
      return new Response(null, {
        status: 302,
        headers: { Location: '/', 'Set-Cookie': `.ASPXAUTH=s${server.session}; path=/; HttpOnly` },
      });
    }
    if (auth !== `s${server.session}`)
      return new Response(null, { status: 302, headers: { Location: '/Home/Logon?ReturnUrl=%2f' } });
    if (path === '/') return new Response(server.blankPages ? '<p>Bienvenue</p>' : HOME);
    if (path === '/Home/GetPayments') return new Response(`<ul>${op('27/11/2026 12:05', '-3,30 €')}</ul>`);
    if (path === '/Home/GetTopups') return new Response(`<ul>${op('28/11/2026 08:00', '+20,00 €')}</ul>`);
    if (path === '/Home/GetBankAccountTransfers') return new Response('<p>Aucun événement</p>');
    if (path === '/Home/GetCounters')
      return new Response(
        JSON.stringify([
          { TypeId: 1, Type: 'Repas', Value: 2, Order: 2 },
          { TypeId: 3, Type: 'Crédit', Value: 1230, Order: 1 },
        ]),
      );
    if (path === '/Home/CreateQrCodeImg') {
      server.qr.push(String(init.body));
      return new Response(JSON.stringify({ images: ['iVBORw0K\nGgo='], validityDate: '28/11/2026 10:05:00' }));
    }
    return new Response('', { status: 404 });
  });
  return { server, fetch };
}

const load = () => freshModule(() => require('../index') as typeof import('../index'));
const signedIn = async () => {
  const izly = load();
  const fake = izlyServer();
  await izly.izlySignIn(CREDS);
  return { izly, ...fake };
};

describe('sign in', () => {
  it('logs in like the form and stores the credentials and session in the keychain', async () => {
    const { server } = await signedIn();
    expect(server.logins).toBe(1);
    expect(JSON.parse(keychain.get('izly_credentials')!)).toEqual(CREDS);
    expect(JSON.parse(keychain.get('izly_session')!)).toMatchObject({ '.ASPXAUTH': 's2' });
  });

  it('rejects a wrong code without storing anything', async () => {
    const izly = load();
    izlyServer().server.code = '000000';
    await expect(izly.izlySignIn(CREDS)).rejects.toBeInstanceOf(izly.IzlyInvalidCredentialsError);
    expect(keychain.has('izly_credentials')).toBe(false);
  });

  it('useIzlyLinked follows the saved credentials', async () => {
    const { izly } = await signedIn();
    const fresh = load();
    const { result } = await renderHook(() => fresh.useIzlyLinked());
    await flush();
    expect(result.current).toBe(true);
    await izly.clearIzly();
    expect(keychain.has('izly_credentials')).toBe(false);
  });
});

describe('session', () => {
  it('reuses the session for every request', async () => {
    const { izly, server } = await signedIn();
    await izly.fetchIzlyBalance();
    await izly.fetchIzlyCounters();
    expect(server.logins).toBe(1);
  });

  it('signs in again once, silently, when the session expired', async () => {
    const { izly, server } = await signedIn();
    server.session++; // the server forgot the session
    await expect(izly.fetchIzlyBalance()).resolves.toMatchObject({ amount: 12.3 });
    expect(server.logins).toBe(2);
  });

  it('treats a signed-out page answered with 200 as an expired session', async () => {
    const { izly, server } = await signedIn();
    server.blankPages = true;
    await expect(izly.fetchIzlyBalance()).rejects.toThrow();
    expect(server.logins).toBe(2); // one silent sign-in, then gives up
  });

  it('shares one sign-in between parallel requests', async () => {
    const { izly, server } = await signedIn();
    server.session++;
    await Promise.all([izly.fetchIzlyBalance(), izly.fetchIzlyOperations(), izly.fetchIzlyCounters()]);
    expect(server.logins).toBe(2);
  });

  it('deletes credentials Izly rejects and never retries them (Izly blocks the account)', async () => {
    const { izly, server } = await signedIn();
    server.session++;
    server.code = '999999'; // the code was changed on the official site
    await expect(izly.fetchIzlyBalance()).rejects.toBeInstanceOf(izly.IzlyInvalidCredentialsError);
    expect(keychain.has('izly_credentials')).toBe(false);
    await expect(izly.fetchIzlyBalance()).rejects.toBeInstanceOf(izly.IzlyNotSignedInError);
    expect(server.logins).toBe(2);
  });
});

describe('data', () => {
  it('balance: parsed and cached', async () => {
    jest.useFakeTimers({ now: 1_800_000_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    const { izly } = await signedIn();
    const balance = await izly.fetchIzlyBalance();
    expect(balance).toEqual({ amount: 12.3, asOf: 'Solde au 28/11/2026 à 09:00', fetchedAt: 1_800_000_000_000 });
    await expect(izly.getCachedBalance()).resolves.toEqual(balance);
  });

  it('history: top-ups, payments and transfers merged, newest first, cached in a file', async () => {
    const { izly } = await signedIn();
    const ops = await izly.fetchIzlyOperations();
    expect(ops.map((o) => [o.kind, o.day, o.amount])).toEqual([
      ['topup', '2026-11-28', 20],
      ['payment', '2026-11-27', -3.3],
    ]);
    await expect(izly.getCachedOperations()).resolves.toEqual(ops);
    expect(keychain.has('izly_operations')).toBe(false); // too big for the keychain
  });

  it('counters: in Izly order, formatted', async () => {
    const { izly } = await signedIn();
    const counters = await izly.fetchIzlyCounters();
    expect(counters.map((c) => [c.label, c.value.replace(/[  ]/g, ' ')])).toEqual([
      ['Crédit', '12,30 €'],
      ['Repas', '2'],
    ]);
  });

  it('payment QR code: a PNG data URI and its expiry (Paris time)', async () => {
    const { izly, server } = await signedIn();
    const qr = await izly.createIzlyQrCode();
    expect(qr.uri).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(new Date(qr.validUntil!).toISOString()).toBe('2026-11-28T09:05:00.000Z');
    expect(server.qr).toEqual(['numberOfQrCodes=1']);
  });

  it('clearIzly removes credentials, session and cached data', async () => {
    const { izly } = await signedIn();
    await izly.fetchIzlyBalance();
    await izly.fetchIzlyOperations();
    await izly.clearIzly();
    expect([...keychain.keys()].filter((k) => k.startsWith('izly'))).toEqual([]);
    expect([...disk.keys()]).toEqual([]);
  });
});

describe('createIzlyQrCode', () => {
  it.each([
    ['not JSON', 'oops'],
    ['no image', JSON.stringify({ images: [] })],
    ['an image that is not base64 (could inject another URI)', JSON.stringify({ images: ['javascript:alert(1)'] })],
  ])('refuses an answer with %s', async (_, body) => {
    const izly = load();
    keychain.set('izly_session', JSON.stringify({ '.ASPXAUTH': 's1' }));
    keychain.set('izly_credentials', JSON.stringify(CREDS));
    mockFetch(() => new Response(body));
    await expect(izly.createIzlyQrCode()).rejects.toThrow();
  });

  it('signs in again when Izly answers "SessionExpired" with 200', async () => {
    const { izly, server, fetch } = await signedIn();
    const real = fetch.getMockImplementation()!;
    let first = true;
    fetch.mockImplementation((input, init) => {
      if (String(input).endsWith('/Home/CreateQrCodeImg') && first) {
        first = false;
        return Promise.resolve(new Response('"SessionExpired"'));
      }
      return real(input, init);
    });
    await expect(izly.createIzlyQrCode()).resolves.toMatchObject({ uri: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(server.logins).toBe(2);
  });
});
