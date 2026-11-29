import { absorbCookies, cookieHeader, decodeEntities, hostOf, inputValue, sameJar, textOf } from '../http';

describe('absorbCookies', () => {
  it('reads every Set-Cookie header', () => {
    const headers = new Headers();
    headers.append('Set-Cookie', 'a=1; Path=/; HttpOnly');
    headers.append('Set-Cookie', 'b=2; Expires=Thu, 01 Jan 2026 00:00:00 GMT');
    const res = new Response(null, { headers });
    expect(absorbCookies({ old: 'x' }, res)).toEqual({ old: 'x', a: '1', b: '2' });
  });

  it('splits a joined header without breaking on the commas of Expires', () => {
    const res = { headers: { get: () => 'a=1; Expires=Thu, 01 Jan 2026 00:00:00 GMT, b=2; Path=/' } } as unknown as Response;
    expect(absorbCookies({}, res)).toEqual({ a: '1', b: '2' });
  });

  it('deletes cookies set to an empty value, without changing the input jar', () => {
    const jar = { a: '1', b: '2' };
    const res = new Response(null, { headers: { 'Set-Cookie': 'a=; Max-Age=0' } });
    expect(absorbCookies(jar, res)).toEqual({ b: '2' });
    expect(jar).toEqual({ a: '1', b: '2' });
  });
});

test('cookieHeader / sameJar', () => {
  expect(cookieHeader({ a: '1', b: '2' })).toBe('a=1; b=2');
  expect(sameJar({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
  expect(sameJar({ a: '1' }, { a: '2' })).toBe(false);
  expect(sameJar({ a: '1' }, { a: '1', b: '2' })).toBe(false);
});

test('decodeEntities / textOf', () => {
  expect(decodeEntities('&lt;b&gt; &amp;amp; &quot;x&quot; &#233;&#xE9;&nbsp;!')).toBe('<b> &amp; "x" éé !');
  expect(textOf('<p>  Solde :<br/>\n <b>9,54&nbsp;€</b> </p>')).toBe('Solde : 9,54 €');
});

test('inputValue', () => {
  const html = '<form><input type="hidden" name="execution" value="e1s1&amp;x"/><input name="other"></form>';
  expect(inputValue(html, 'execution')).toBe('e1s1&x');
  expect(inputValue(html, 'other')).toBeNull();
  expect(inputValue(html, 'missing')).toBeNull();
});

test('hostOf', () => {
  expect(hostOf('https://mon-espace.izly.fr/Home?x=1')).toBe('mon-espace.izly.fr');
  expect(hostOf('not a url')).toBeNull();
});
