import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule } from '../../../tests/helpers';

// A fresh copy each time (the key index is cached in memory), with the keychain mock it uses.
const load = () =>
  freshModule(() => ({
    ...(require('../storage') as typeof import('../storage')),
    ...(require('../prefs') as typeof import('../prefs')),
    SecureStore: require('expo-secure-store') as Record<'getItemAsync' | 'setItemAsync' | 'deleteItemAsync', jest.Mock>,
  }));

test('stores every item readable only on this unlocked device', async () => {
  const s = load();
  await s.setItem('k', 'v');
  expect(s.SecureStore.setItemAsync).toHaveBeenCalledWith('k', 'v', { keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY' });
  await expect(s.getItem('k')).resolves.toBe('v');
  await s.removeItem('k');
  await expect(s.getItem('k')).resolves.toBeNull();
});

test('JSON helpers: invalid JSON reads as null', async () => {
  const s = load();
  await s.setJson('j', { a: [1] });
  await expect(s.getJson('j')).resolves.toEqual({ a: [1] });
  keychain.set('bad', '{nope');
  await expect(s.getJson('bad')).resolves.toBeNull();
  await expect(s.getJson('missing')).resolves.toBeNull();
});

test('keychain errors behave like an empty store', async () => {
  const s = load();
  keychain.set('k', 'v');
  s.SecureStore.getItemAsync.mockRejectedValueOnce(new Error('locked'));
  await expect(s.getItem('k')).resolves.toBeNull();
  s.SecureStore.setItemAsync.mockRejectedValueOnce(new Error('locked'));
  await expect(s.setItem('k2', 'v')).resolves.toBeUndefined();
  expect(keychain.has('k2')).toBe(false);
  s.SecureStore.deleteItemAsync.mockRejectedValueOnce(new Error('locked'));
  await expect(s.removeItem('k')).resolves.toBeUndefined();
});

test('prefs are stored under pref_<key>', async () => {
  const s = load();
  await s.setPref('theme_mode', 'dark');
  expect(keychain.get('pref_theme_mode')).toBe('dark');
  await expect(s.getPref('theme_mode')).resolves.toBe('dark');
});

describe('wipeStorage', () => {
  it('deletes every key ever written (from the index), concurrent writes included', async () => {
    const s = load();
    await Promise.all([s.setItem('a', '1'), s.setItem('b', '2'), s.setPref('c', '3')]);
    await flush();
    expect(JSON.parse(keychain.get('storage_index')!).sort()).toEqual(['a', 'b', 'pref_c']);
    await s.wipeStorage();
    expect([...keychain.keys()]).toEqual([]);
  });

  it('also deletes keys written before the index existed', async () => {
    keychain.set('edt_token', 't');
    keychain.set('pref_onboarding_done', '1');
    keychain.set('unrelated_unknown', 'x');
    await load().wipeStorage();
    expect([...keychain.keys()]).toEqual(['unrelated_unknown']);
  });
});
