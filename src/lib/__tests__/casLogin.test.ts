import { headersOf, mockFetch } from '../../../tests/helpers';
import { casTicket, InvalidCredentialsError } from '../casLogin';

const SERVICE = 'https://backend-mobile.univ-avignon.fr/casauth';
const form = '<form><input type="hidden" name="execution" value="e1s1"/></form>';

describe('casTicket', () => {
  it('posts the form with the session cookie and returns the ticket from the redirect', async () => {
    const fetch = mockFetch((url, init) =>
      init.method === 'POST'
        ? new Response(null, { status: 302, headers: { Location: `${SERVICE}?ticket=ST-42-abc` } })
        : new Response(form, { headers: { 'Set-Cookie': 'JSESSIONID=s1; Path=/cas' } }),
    );
    await expect(casTicket(SERVICE, 'jdupont', 'p&ss=word')).resolves.toBe('ST-42-abc');

    const [getUrl, getInit] = fetch.mock.calls[0];
    expect(getUrl).toBe(`https://cas.univ-avignon.fr/cas/login?service=${encodeURIComponent(SERVICE)}`);
    expect(getInit).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    const post = fetch.mock.calls[1][1]!;
    expect(headersOf(post).cookie).toBe('JSESSIONID=s1');
    expect(Object.fromEntries(new URLSearchParams(String(post.body)))).toMatchObject({
      username: 'jdupont',
      password: 'p&ss=word',
      execution: 'e1s1',
      _eventId: 'submit',
    });
  });

  it('wrong password: the form comes back → InvalidCredentialsError', async () => {
    mockFetch(() => new Response(form));
    await expect(casTicket(SERVICE, 'u', 'bad')).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('does not accept a redirect to another service', async () => {
    mockFetch((url, init) =>
      init.method === 'POST'
        ? new Response(null, { status: 302, headers: { Location: 'https://evil.com/?ticket=ST-1' } })
        : new Response(form),
    );
    await expect(casTicket(SERVICE, 'u', 'p')).rejects.toThrow('Unexpected CAS response (HTTP 302)');
  });

  it('fails clearly when the login form cannot be read', async () => {
    mockFetch(() => new Response('<html>maintenance</html>', { status: 503 }));
    await expect(casTicket(SERVICE, 'u', 'p')).rejects.toThrow('HTTP 503');
  });
});
