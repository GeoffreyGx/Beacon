import { Linking } from 'react-native';
import type { ShouldStartLoadRequest, WebViewMessageEvent } from 'react-native-webview/lib/WebViewTypes';
import { allowOnly, newMessageNonce, postScript, trustedMessage } from '../webview';

const HOSTS = ['cas.univ-avignon.fr'];
const req = (url: string, isTopFrame?: boolean) => ({ url, isTopFrame }) as ShouldStartLoadRequest;
const msg = (url: string, data: string) => ({ nativeEvent: { url, data } }) as WebViewMessageEvent;

describe('allowOnly', () => {
  let openURL: jest.SpyInstance;
  beforeEach(() => {
    openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  });

  it('allows https pages on the expected hosts, sub-frames and about:blank', () => {
    expect(allowOnly(req('https://cas.univ-avignon.fr/cas/login'), HOSTS)).toBe(true);
    expect(allowOnly(req('https://ads.example.com/frame', false), HOSTS)).toBe(true);
    expect(allowOnly(req('about:blank'), HOSTS)).toBe(true);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('opens other web links in the browser instead', () => {
    expect(allowOnly(req('https://www.univ-avignon.fr/aide'), HOSTS)).toBe(false);
    expect(allowOnly(req('http://cas.univ-avignon.fr/cas/login'), HOSTS)).toBe(false); // not https
    expect(openURL.mock.calls).toEqual([['https://www.univ-avignon.fr/aide'], ['http://cas.univ-avignon.fr/cas/login']]);
  });

  it('blocks other schemes without opening them', () => {
    expect(allowOnly(req('javascript:alert(1)'), HOSTS)).toBe(false);
    expect(allowOnly(req('intent://scan#Intent;end'), HOSTS)).toBe(false);
    expect(allowOnly(req('file:///etc/passwd'), HOSTS)).toBe(false);
    expect(openURL).not.toHaveBeenCalled();
  });

  it('does not accept a look-alike host', () => {
    expect(allowOnly(req('https://cas.univ-avignon.fr.evil.com/'), HOSTS)).toBe(false);
  });
});

describe('message nonce', () => {
  it('makes a fresh 128-bit hex nonce each time', () => {
    const a = newMessageNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newMessageNonce()).not.toBe(a);
  });

  it('postScript signs messages with the nonce', () => {
    const posted: string[] = [];
    const window = { ReactNativeWebView: { postMessage: (s: string) => posted.push(s) } };
    new Function('window', `(${postScript('n"1')})({ a: 1 })`)(window);
    expect(JSON.parse(posted[0])).toEqual({ a: 1, nonce: 'n"1' });
  });

  it('trustedMessage needs the expected host and nonce', () => {
    const data = JSON.stringify({ nonce: 'abc', user: 'x' });
    expect(trustedMessage(msg('https://cas.univ-avignon.fr/x', data), HOSTS, 'abc')).toEqual({ nonce: 'abc', user: 'x' });
    expect(trustedMessage(msg('https://evil.com/', data), HOSTS, 'abc')).toBeNull();
    expect(trustedMessage(msg('https://cas.univ-avignon.fr/x', data), HOSTS, 'other')).toBeNull();
    expect(trustedMessage(msg('https://cas.univ-avignon.fr/x', 'not json'), HOSTS, 'abc')).toBeNull();
    expect(trustedMessage(msg('https://cas.univ-avignon.fr/x', 'null'), HOSTS, 'abc')).toBeNull();
  });
});
