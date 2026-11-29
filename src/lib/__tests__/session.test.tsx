import { act, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';
import { __files as disk } from 'expo-file-system';
import { __store as keychain } from 'expo-secure-store';
import { edtServer, event, favori } from '../../../tests/edtServer';
import { setLang } from '../../../tests/i18n';
import { flush } from '../../../tests/helpers';
import { t } from '../i18n';
import { PersonalDataProvider, usePersonalData, defaultFavori } from '../personalData';
import { SessionProvider, useSession } from '../sessionContext';
import { useRoomEvents } from '../useRoomEvents';

const wrapper = ({ children }: { children: ReactNode }) => <SessionProvider>{children}</SessionProvider>;
const withData = ({ children }: { children: ReactNode }) => (
  <SessionProvider>
    <PersonalDataProvider>{children}</PersonalDataProvider>
  </SessionProvider>
);
const settle = () => act(() => flush(20));

beforeEach(() => setLang('fr'));

describe('SessionProvider', () => {
  it('reads the saved token, signs in and out', async () => {
    keychain.set('edt_token', 'tok');
    const { result } = await renderHook(() => useSession(), { wrapper });
    await settle();
    expect(result.current.token).toBe('tok');

    keychain.set('cas_credentials', '{"username":"u","password":"p"}');
    keychain.set('izly_credentials', '{"username":"u","password":"1"}');
    keychain.set('student_card_v2', '{}');
    disk.set('file:///document/izly-operations.json', new Uint8Array());
    await act(() => result.current.signOut('Au revoir'));
    expect(result.current).toMatchObject({ token: null, message: 'Au revoir' });
    expect([...keychain.keys()].filter((k) => !k.startsWith('storage_index'))).toEqual([]);
    expect([...disk.keys()]).toEqual([]);

    await act(() => result.current.signIn('new'));
    expect(result.current).toMatchObject({ token: 'new', message: undefined });
    expect(keychain.get('edt_token')).toBe('new');
  });

  it('expire: renews the token silently with the saved credentials, once for several callers', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'old');
    keychain.set('cas_credentials', '{"username":"u","password":"pw"}');
    const { result } = await renderHook(() => useSession(), { wrapper });
    await settle();
    let renewed: boolean[] = [];
    await act(async () => {
      renewed = await Promise.all([result.current.expire(), result.current.expire()]);
    });
    expect(renewed).toEqual([true, true]);
    expect(result.current.token).toBe('tok1');
    expect(server.issued).toBe(1);
  });

  it('expire: logs out when the password was changed, and forgets it', async () => {
    edtServer().server.password = 'changed';
    keychain.set('edt_token', 'old');
    keychain.set('cas_credentials', '{"username":"u","password":"pw"}');
    const { result } = await renderHook(() => useSession(), { wrapper });
    await settle();
    await act(() => result.current.expire());
    expect(result.current).toMatchObject({ token: null, message: t('session.expired') });
    expect(keychain.has('cas_credentials')).toBe(false);
  });

  it('expire: keeps the session when CAS cannot be reached', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    edtServer().server.password = null;
    keychain.set('edt_token', 'old');
    keychain.set('cas_credentials', '{"username":"u","password":"pw"}');
    const { result } = await renderHook(() => useSession(), { wrapper });
    await settle();
    let ok = true;
    await act(async () => {
      ok = await result.current.expire();
    });
    expect(ok).toBe(false);
    expect(result.current.token).toBe('old');
    expect(keychain.has('cas_credentials')).toBe(true);
  });

  it('useSession outside the provider is a programming error', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(renderHook(() => useSession())).rejects.toThrow('inside <SessionProvider>');
  });
});

describe('PersonalDataProvider', () => {
  it('shows the default favori, with travel slots and holidays kept apart', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'tok');
    server.favoris = [favori(1), favori(2, true)];
    server.events['/events_favori/2'] = [event('Matière : Maths'), event('Temps de déplacement'), event('Férié')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.selected?.id).toBe(2);
    expect(result.current.events?.map((e) => e.title)).toEqual(['Matière : Maths']);
    expect(result.current.travel).toHaveLength(1);
    expect(result.current.holidays).toHaveLength(1);
    expect(result.current.loading).toBe(false);
  });

  it('remembers the picked favori, and loads each favori once', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'tok');
    server.favoris = [favori(1, true), favori(2)];
    server.events['/events_favori/1'] = [event('Un')];
    server.events['/events_favori/2'] = [event('Deux')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    await act(async () => result.current.selectFavori(2));
    await settle();
    expect(result.current.events?.[0].title).toBe('Deux');
    expect(keychain.get('pref_favori_id')).toBe('2');
    await act(async () => result.current.selectFavori(1));
    await settle();
    expect(result.current.events?.[0].title).toBe('Un');
    expect(server.calls.filter((c) => c.includes('/events_favori/1'))).toHaveLength(1);
  });

  it('starts with the saved favori (not the default first)', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'tok');
    keychain.set('pref_favori_id', '2');
    server.favoris = [favori(1, true), favori(2)];
    server.events['/events_favori/1'] = [event('Un')];
    server.events['/events_favori/2'] = [event('Deux')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.selected?.id).toBe(2);
    expect(server.calls.some((c) => c.includes('/events_favori/1'))).toBe(false);
  });

  it('without favoris, falls back to the personal timetable', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'tok');
    server.events['/events_perso?autre=false'] = [event('Perso')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.selected).toBeNull();
    expect(result.current.events?.[0].title).toBe('Perso');
  });

  it('an expired token is renewed silently and the data loaded with the new one', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'expired');
    keychain.set('cas_credentials', '{"username":"u","password":"pw"}');
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Un')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current).toMatchObject({ error: null, events: [expect.objectContaining({ title: 'Un' })] });
  });

  it('shows errors', async () => {
    const { server } = edtServer();
    keychain.set('edt_token', 'tok');
    server.favoris = [favori(9, true)];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.error).toContain('404 Not Found');
    expect(result.current.loading).toBe(false);
  });

  it('defaultFavori', () => {
    expect(defaultFavori([favori(1), favori(2, true)])?.id).toBe(2);
    expect(defaultFavori([favori(1), favori(2)])?.id).toBe(1);
    expect(defaultFavori([])).toBeUndefined();
    expect(defaultFavori(null)).toBeUndefined();
  });
});

describe('useRoomEvents', () => {
  const rooms = Array.from({ length: 10 }, (_, i) => `R${i}`);

  it('loads every room (a few at a time) and caches them', async () => {
    const { server } = edtServer();
    for (const r of rooms) server.events[`/events_salle/${r}`] = [event(r)];
    const onUnauthorized = jest.fn();
    const { result, rerender } = await renderHook(
      ({ codes }: { codes: string[] }) => useRoomEvents('tok', codes, onUnauthorized),
      { initialProps: { codes: rooms } },
    );
    await settle();
    expect(rooms.map((r) => (result.current.get(r) as { title: string }[])[0].title)).toEqual(rooms);
    await rerender({ codes: rooms.slice(0, 3) });
    await settle();
    expect(server.calls).toHaveLength(10);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('a restricted room is an error, not a logout', async () => {
    const { server } = edtServer();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    server.events['/events_salle/A'] = [event('A')];
    server.restricted.add('B');
    const onUnauthorized = jest.fn();
    const { result } = await renderHook(() => useRoomEvents('tok', ['A', 'B'], onUnauthorized));
    await settle();
    expect(result.current.get('B')).toBe('error');
    expect(result.current.get('A')).toHaveLength(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('reports an expired token once', async () => {
    edtServer();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const onUnauthorized = jest.fn();
    await renderHook(() => useRoomEvents('expired', rooms, onUnauthorized));
    await settle();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('revalidate re-downloads every room and keeps the data on failure', async () => {
    const { server, fetch } = edtServer();
    server.events['/events_salle/A'] = [event('A')];
    const { result } = await renderHook(() => useRoomEvents('tok', ['A'], () => {}));
    await settle();
    server.events['/events_salle/A'] = [event('A2')];
    await act(() => result.current.revalidate());
    expect((result.current.get('A') as { title: string }[])[0].title).toBe('A2');
    fetch.mockImplementation(() => Promise.reject(new TypeError('offline')));
    await act(() => result.current.revalidate());
    expect((result.current.get('A') as { title: string }[])[0].title).toBe('A2');
  });
});

test('the providers render their children', async () => {
  edtServer();
  await render(
    <SessionProvider>
      <PersonalDataProvider>
        <Text>Accueil</Text>
      </PersonalDataProvider>
    </SessionProvider>,
  );
  expect(screen.getByText('Accueil')).toBeOnTheScreen();
});
