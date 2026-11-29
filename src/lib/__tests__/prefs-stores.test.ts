// The small preference stores: pinned rooms, bus stops, onboarding, credentials, token.
import { act, renderHook } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule } from '../../../tests/helpers';

const fresh = <T>(path: string) => freshModule(() => require(path) as T);

describe('pinned rooms', () => {
  type M = typeof import('../pinnedRooms');

  it('pinnedFirst: pinned rooms first in pinning order, the others unchanged', () => {
    const { pinnedFirst } = require('../pinnedRooms') as M;
    const rooms = ['A', 'B', 'C', 'D'].map((code) => ({ code }));
    expect(
      pinnedFirst(rooms, [
        { code: 'D', name: '' },
        { code: 'B', name: '' },
        { code: 'X', name: '' },
      ]).map((r) => r.code),
    ).toEqual(['D', 'B', 'A', 'C']);
  });

  it('toggles and saves pins, keeping pins made before the saved list was read', async () => {
    keychain.set('pref_pinned_rooms', JSON.stringify([{ code: 'S1', name: 'Salle 1' }, { bad: true }]));
    const m = fresh<M>('../pinnedRooms');
    m.togglePinnedRoom({ code: 'S2', name: 'Salle 2' }); // before the store is loaded
    const { result } = await renderHook(() => m.usePinnedRooms());
    await act(() => flush());
    expect(result.current.map((r) => r.code)).toEqual(['S1', 'S2']);
    await act(async () => m.togglePinnedRoom({ code: 'S1', name: 'Salle 1' }));
    expect(result.current.map((r) => r.code)).toEqual(['S2']);
    await flush();
    expect(JSON.parse(keychain.get('pref_pinned_rooms')!)).toEqual([{ code: 'S2', name: 'Salle 2' }]);
  });

  it('ignores a corrupt saved list', async () => {
    keychain.set('pref_pinned_rooms', '{not json');
    const m = fresh<M>('../pinnedRooms');
    const { result } = await renderHook(() => m.usePinnedRooms());
    await act(() => flush());
    expect(result.current).toEqual([]);
  });
});

describe('bus preferences', () => {
  type M = typeof import('../busPrefs');
  const prefs = async (m: M) => {
    const hook = await renderHook(() => m.useBusPrefs());
    await act(() => flush());
    return hook.result;
  };

  it('defaults to St Lazare / Grand Avignon without a home stop', async () => {
    expect((await prefs(fresh<M>('../busPrefs'))).current).toEqual({
      homeStop: null,
      centreStop: 'St Lazare',
      campusStop: 'Grand Avignon',
      widgetStop: null,
    });
  });

  it('migrates old values (merged Centre-ville stop, v1 widget ids) and ignores unknown stops', async () => {
    keychain.set('pref_bus_centre_stop', 'Université');
    keychain.set('pref_bus_home_stop', 'St Lazare / Université');
    keychain.set('pref_bus_widget_stop', 'St Lazare / Université');
    keychain.set('pref_bus_campus_stop', 'montaigne');
    expect((await prefs(fresh<M>('../busPrefs'))).current).toEqual({
      homeStop: 'Université',
      centreStop: 'Université',
      campusStop: 'Montaigne',
      widgetStop: 'Université',
    });
    keychain.set('pref_bus_centre_stop', 'Gare');
    keychain.set('pref_bus_campus_stop', 'Nowhere');
    expect((await prefs(fresh<M>('../busPrefs'))).current).toMatchObject({
      centreStop: 'St Lazare',
      campusStop: 'Grand Avignon',
    });
  });

  it('saves each change', async () => {
    const m = fresh<M>('../busPrefs');
    const result = await prefs(m);
    await act(async () => {
      m.setHomeStop('Gare Centre');
      m.setCentreStop('Université');
      m.setCampusStop('Agrosciences');
      m.setWidgetStop(null);
    });
    await flush();
    expect(result.current).toEqual({
      homeStop: 'Gare Centre',
      centreStop: 'Université',
      campusStop: 'Agrosciences',
      widgetStop: null,
    });
    expect(keychain.get('pref_bus_home_stop')).toBe('Gare Centre');
    expect(keychain.get('pref_bus_widget_stop')).toBe('');
  });
});

describe('onboarding', () => {
  type M = typeof import('../onboarding');
  it('is not done on a new install, done once completed (and saved)', async () => {
    const m = fresh<M>('../onboarding');
    const { result } = await renderHook(() => m.useOnboardingDone());
    await act(() => flush());
    expect(result.current).toBe(false);
    await act(async () => m.completeOnboarding());
    expect(result.current).toBe(true);
    await flush();
    expect(keychain.get('pref_onboarding_done')).toBe('1');
  });
});

describe('credentials and token', () => {
  it('only returns complete credentials', async () => {
    const c = require('../credentials') as typeof import('../credentials');
    await expect(c.getCredentials()).resolves.toBeNull();
    await c.saveCredentials({ username: 'u', password: 'p' });
    await expect(c.getCredentials()).resolves.toEqual({ username: 'u', password: 'p' });
    keychain.set('cas_credentials', JSON.stringify({ username: 'u', password: '' }));
    await expect(c.getCredentials()).resolves.toBeNull();
    await c.clearCredentials();
    expect(keychain.has('cas_credentials')).toBe(false);
  });

  it('keeps the timetable token in the keychain', async () => {
    const s = require('../session') as typeof import('../session');
    await s.setToken('tok');
    await expect(s.getToken()).resolves.toBe('tok');
    await s.clearToken();
    await expect(s.getToken()).resolves.toBeNull();
  });
});
