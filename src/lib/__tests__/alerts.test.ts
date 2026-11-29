import { renderHook } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { setLang } from '../../../tests/i18n';
import { flush, freshModule } from '../../../tests/helpers';
import { localized } from '../alerts';

jest.mock('../beaconApi', () => ({ beaconApiAvailable: true, beaconRequest: jest.fn() }));
jest.mock('../content', () => ({ syncContent: jest.fn(), readContentJson: jest.fn() }));

/** Fresh alerts module with a fake content cache: file name → [sha256, JSON content]. */
function load(files: Record<string, [string, unknown]>) {
  return freshModule(() => {
    const content = require('../content') as { syncContent: jest.Mock; readContentJson: jest.Mock };
    const state = { files };
    content.syncContent.mockImplementation(async () => ({
      schema: 1,
      revision: 'r',
      generatedAt: '',
      meta: {},
      files: Object.fromEntries(
        Object.entries(state.files).map(([n, [sha]]) => [n, { sha256: sha, url: '', size: 0, contentType: '', updatedAt: '' }]),
      ),
    }));
    content.readContentJson.mockImplementation(async (name: string) => state.files[name]?.[1] ?? null);
    return {
      ...(require('../alerts') as typeof import('../alerts')),
      ...(require('../debugOverride') as typeof import('../debugOverride')),
      state,
      content,
    };
  });
}

async function visible(mod: ReturnType<typeof load>) {
  await mod.refreshAlerts();
  const { result } = await renderHook(() => mod.useVisibleAlerts());
  return result.current;
}

const alert = (extra: object = {}) => ({ style: 'normal', title: 'Titre', content: 'Texte', ...extra });

test('every valid alert-*.json file is an alert, most severe first', async () => {
  const mod = load({
    'alert-b.json': ['s1', alert({ style: 'maintenance' })],
    'alert-a.json': ['s2', alert()],
    'alert-c.json': ['s3', alert({ style: 'major', dismissible: false, unverified: true })],
    'news.json': ['s4', alert()], // not an alert file
  });
  const alerts = await visible(mod);
  expect(alerts.map((a) => [a.key, a.style])).toEqual([
    ['alert-c.json@s3', 'major'],
    ['alert-b.json@s1', 'maintenance'],
    ['alert-a.json@s2', 'normal'],
  ]);
  expect(alerts[0]).toMatchObject({ dismissible: false, unverified: true });
  expect(alerts[2]).toMatchObject({ dismissible: true, unverified: false, startsAt: null, endsAt: null });
});

test.each([
  ['an unknown style', alert({ style: 'urgent' })],
  ['an empty title', alert({ title: ' ' })],
  ['a non-string translation', alert({ content: { fr: 'x', en: 3 } })],
  ['an empty translation object', alert({ title: {} })],
  ['an invalid date', alert({ startsAt: 'tomorrow' })],
  ['a non-boolean dismissible', alert({ dismissible: 'no' })],
  ['a non-boolean unverified', alert({ unverified: 1 })],
  ['not an object', 'alert'],
])('ignores a file with %s', async (_, body) => {
  const mod = load({ 'alert-x.json': ['s', body], 'alert-ok.json': ['s', alert()] });
  expect((await visible(mod)).map((a) => a.key)).toEqual(['alert-ok.json@s']);
});

test('shows alerts between startsAt and endsAt only', async () => {
  jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00+01:00'), doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  const mod = load({
    'alert-past.json': ['s', alert({ endsAt: '2026-12-01T09:00:00+01:00' })],
    'alert-now.json': ['s', alert({ startsAt: '2026-12-01T08:00:00+01:00', endsAt: '2026-12-01T18:00:00+01:00' })],
    'alert-later.json': ['s', alert({ startsAt: '2026-12-02T08:00:00+01:00' })],
  });
  expect((await visible(mod)).map((a) => a.key)).toEqual(['alert-now.json@s']);
});

test('test alerts only show with the development switch', async () => {
  const mod = load({ 'alert-t.json': ['s', alert({ style: 'test' })] });
  expect(await visible(mod)).toEqual([]);
  mod.setTestAlerts(true);
  expect((await visible(mod)).map((a) => a.style)).toEqual(['test']);
});

test('a dismissed alert stays hidden until its file changes; stale dismissals are forgotten', async () => {
  const mod = load({ 'alert-a.json': ['v1', alert()] });
  const [a] = await visible(mod);
  await mod.dismissAlert(a.key);
  expect(await visible(mod)).toEqual([]);
  expect(JSON.parse(keychain.get('pref_dismissed_alerts')!)).toEqual(['alert-a.json@v1']);

  mod.state.files = { 'alert-a.json': ['v2', alert({ title: 'Modifié' })] };
  expect((await visible(mod)).map((x) => x.key)).toEqual(['alert-a.json@v2']);
  expect(JSON.parse(keychain.get('pref_dismissed_alerts')!)).toEqual([]);
});

test('dismissals survive a restart', async () => {
  keychain.set('pref_dismissed_alerts', JSON.stringify(['alert-a.json@v1', 42]));
  const mod = load({ 'alert-a.json': ['v1', alert()], 'alert-b.json': ['v1', alert()] });
  expect((await visible(mod)).map((a) => a.key)).toEqual(['alert-b.json@v1']);
});

test('syncs at most every 15 minutes unless forced (pull to refresh)', async () => {
  const mod = load({});
  const { AppState } = require('react-native');
  const listeners: ((s: string) => void)[] = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
    listeners.push(fn as (s: string) => void);
    return { remove: () => {} };
  });
  await renderHook(() => mod.useAlertsSync());
  await flush(10);
  listeners.forEach((l) => l('active'));
  await flush(10);
  expect(mod.content.syncContent).toHaveBeenCalledTimes(1);
  await mod.refreshAlerts();
  expect(mod.content.syncContent).toHaveBeenCalledTimes(2);
});

test('localized: app language, then French, English, any', async () => {
  await setLang('de');
  expect(localized('Texte')).toBe('Texte');
  expect(localized({ fr: 'Bonjour', de: 'Hallo' })).toBe('Hallo');
  expect(localized({ fr: 'Bonjour', en: 'Hello' })).toBe('Bonjour');
  expect(localized({ en: 'Hello', it: 'Ciao' })).toBe('Hello');
  expect(localized({ it: 'Ciao' })).toBe('Ciao');
});
