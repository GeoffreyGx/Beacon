// Offline copy of the timetable and of the pinned rooms (offlineCache.ts), as the screens use it.
import type { ReactNode } from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import { __store as keychain } from 'expo-secure-store';
import { __files as disk } from 'expo-file-system';
import { __emit } from 'expo-network';
import { edtServer, event, favori } from '../../../tests/edtServer';
import { setLang } from '../../../tests/i18n';
import { flush } from '../../../tests/helpers';
import { OfflineNotice } from '../../components/OfflineNotice';
import {
  readOfflineRoom,
  readOfflineTimetables,
  saveOfflineFavoris,
  saveOfflineRoom,
  saveOfflineTimetable,
} from '../offlineCache';
import { PersonalDataProvider, usePersonalData } from '../personalData';
import { SessionProvider } from '../sessionContext';
import { useRoomEvents } from '../useRoomEvents';

const withData = ({ children }: { children: ReactNode }) => (
  <SessionProvider>
    <PersonalDataProvider>{children}</PersonalDataProvider>
  </SessionProvider>
);
const settle = () => act(() => flush(20));
const reconnect = () => act(async () => __emit({ isConnected: true, isInternetReachable: true }));
const titles = (events: { title: string }[] | null | undefined) => events?.map((e) => e.title);

beforeEach(async () => {
  await setLang('fr');
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  keychain.set('edt_token', 'tok');
});

describe('PersonalDataProvider offline', () => {
  it('saves what it downloads, for the next launch', async () => {
    const { server } = edtServer();
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Maths')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.sync).toBe('fresh');
    const saved = await readOfflineTimetables();
    expect(saved.favoris?.data).toEqual([favori(1, true)]);
    expect(titles(saved.timetables[1]?.data)).toEqual(['Maths']);
  });

  it('shows the saved copy without network, and downloads again as soon as the network is back', async () => {
    const { server } = edtServer();
    server.offline = true;
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths'), event('Temps de déplacement')], 2000);
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current).toMatchObject({ sync: 'offline', savedAt: 2000, error: null, loading: false });
    expect(result.current.selected?.id).toBe(1);
    expect(titles(result.current.events)).toEqual(['Maths']);
    expect(result.current.travel).toHaveLength(1);

    server.offline = false;
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Physique')];
    await reconnect();
    await settle();
    expect(result.current.sync).toBe('fresh');
    expect(titles(result.current.events)).toEqual(['Physique']);
    expect(result.current.savedAt).toBeGreaterThan(2000);
  });

  it('without a saved copy, shows the error until the network is back', async () => {
    const { server } = edtServer();
    server.offline = true;
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.error).toBe('Network request failed');
    expect(result.current.events).toBeNull();

    server.offline = false;
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Maths')];
    await reconnect();
    await settle();
    expect(result.current.error).toBeNull();
    expect(titles(result.current.events)).toEqual(['Maths']);
  });

  it('reload keeps the timetable shown, and keeps it when the download fails', async () => {
    const { server } = edtServer();
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Maths')];
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    server.offline = true;
    await act(async () => result.current.reload());
    await settle();
    expect(result.current).toMatchObject({ sync: 'offline', error: null, refreshing: false });
    expect(titles(result.current.events)).toEqual(['Maths']);
  });

  it('reload when already offline tries again, stays offline while it fails, and refreshes once online', async () => {
    const { server } = edtServer();
    server.offline = true;
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths')], 2000);
    const { result } = await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(result.current.sync).toBe('offline');

    const before = server.calls.length;
    await act(async () => result.current.reload());
    expect(result.current.sync).toBe('offline');
    await settle();
    expect(server.calls.length).toBeGreaterThan(before);
    expect(result.current).toMatchObject({ sync: 'offline', refreshing: false, savedAt: 2000 });

    server.offline = false;
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Physique')];
    await act(async () => result.current.reload());
    await settle();
    expect(result.current).toMatchObject({ sync: 'fresh', refreshing: false });
    expect(titles(result.current.events)).toEqual(['Physique']);
  });

  it('a session error is not taken for a network one', async () => {
    const { server } = edtServer();
    server.valid.clear(); // token rejected, no saved credentials → logged out
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths')], 2000);
    await renderHook(() => usePersonalData(), { wrapper: withData });
    await settle();
    expect(keychain.has('edt_token')).toBe(false);
    expect(disk.has('file:///document/offline-timetable.json')).toBe(false);
  });
});

describe('OfflineNotice', () => {
  const Notice = () => (
    <SessionProvider>
      <PersonalDataProvider>
        <OfflineNotice variant="card" />
      </PersonalDataProvider>
    </SessionProvider>
  );

  it('says the timetable shown is the saved copy, and since when', async () => {
    const { server } = edtServer();
    server.offline = true;
    const savedAt = Date.parse('2026-12-01T14:30:00+01:00');
    await saveOfflineFavoris([favori(1, true)], savedAt);
    await saveOfflineTimetable(1, [event('Maths')], savedAt);
    await render(<Notice />);
    await settle();
    expect(screen.getByText('Hors ligne')).toBeTruthy();
    expect(screen.getByText(/^Emploi du temps enregistré : Mar\.? 1 déc\.?, 14:30$/)).toBeTruthy();
  });

  it('stays up after "Réessayer" while the network is still down', async () => {
    const { server } = edtServer();
    server.offline = true;
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths')], 2000);
    await render(<Notice />);
    await settle();
    await fireEvent.press(screen.getByText('Réessayer'));
    await settle();
    expect(screen.getByText('Hors ligne')).toBeTruthy();
    expect(screen.getByText('Réessayer')).toBeTruthy();
  });

  it('inline: only an icon, and only when offline', async () => {
    const { server } = edtServer();
    server.offline = true;
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths')], Date.parse('2026-12-01T14:30:00+01:00'));
    await render(
      <SessionProvider>
        <PersonalDataProvider>
          <OfflineNotice variant="inline" />
        </PersonalDataProvider>
      </SessionProvider>,
    );
    await settle();
    expect(screen.queryByText(/Hors ligne/)).toBeNull();
    expect(screen.getByLabelText(/^Hors ligne\. Emploi du temps enregistré : /)).toBeTruthy();
  });

  it('shows nothing once the timetable is downloaded', async () => {
    const { server } = edtServer();
    server.favoris = [favori(1, true)];
    server.events['/events_favori/1'] = [event('Maths')];
    await saveOfflineFavoris([favori(1, true)], 1000);
    await saveOfflineTimetable(1, [event('Maths')], 1000);
    await render(<Notice />);
    await settle();
    expect(screen.queryByText('Hors ligne')).toBeNull();
    expect(screen.queryByText('Mise à jour…')).toBeNull();
  });
});

describe('useRoomEvents offline', () => {
  it('saves the pinned rooms and shows their copy without network, then downloads them again', async () => {
    const { server } = edtServer();
    const later = event('Cours', '2099-01-05T08:00:00+01:00', '2099-01-05T10:00:00+01:00');
    server.events['/events_salle/A'] = [later];
    const first = await renderHook(() => useRoomEvents('tok', ['A'], () => {}, { offlineCodes: ['A'] }));
    await settle();
    expect((await readOfflineRoom('A'))?.data).toEqual([later]);
    await first.unmount();

    server.offline = true;
    const { result } = await renderHook(() => useRoomEvents('tok', ['A', 'B'], () => {}, { offlineCodes: ['A', 'B'] }));
    await settle();
    expect(titles(result.current.get('A') as { title: string }[])).toEqual(['Cours']);
    expect(result.current.savedAt('A')).toEqual(expect.any(Number));
    expect(result.current.get('B')).toBe('error');

    server.offline = false;
    server.events['/events_salle/A'] = [event('Nouveau', '2099-01-05T08:00:00+01:00', '2099-01-05T10:00:00+01:00')];
    server.events['/events_salle/B'] = [];
    await reconnect();
    await settle();
    expect(titles(result.current.get('A') as { title: string }[])).toEqual(['Nouveau']);
    expect(result.current.savedAt('A')).toBeUndefined();
    expect(result.current.get('B')).toEqual([]);
  });

  it('shows the saved copy at once while a slow download runs, without calling it offline', async () => {
    const { fetch } = edtServer();
    const saved = event('Sauvé', '2099-01-05T08:00:00+01:00', '2099-01-05T10:00:00+01:00');
    await saveOfflineRoom('A', [saved], ['A']);
    let answer!: (r: Response) => void;
    fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    const { result } = await renderHook(() => useRoomEvents('tok', ['A'], () => {}, { offlineCodes: ['A'] }));
    await settle();
    expect(result.current.get('A')).toEqual([saved]);
    expect(result.current.savedAt('A')).toBeUndefined();
    expect(result.current.offline).toBe(false);
    await act(async () => answer(new Response(JSON.stringify({ results: [] }))));
    await settle();
    expect(result.current.get('A')).toEqual([]);
  });

  it('only the rooms in offlineCodes are kept, and their failure sets offline', async () => {
    const { server } = edtServer();
    server.events['/events_salle/A'] = [];
    server.events['/events_salle/B'] = [];
    await renderHook(() => useRoomEvents('tok', ['A', 'B'], () => {}, { offlineCodes: ['B'] }));
    await settle();
    expect(await readOfflineRoom('A')).toBeNull();
    expect(await readOfflineRoom('B')).not.toBeNull();

    server.offline = true;
    const { result } = await renderHook(() => useRoomEvents('tok', ['A', 'B'], () => {}, { offlineCodes: ['B'] }));
    await settle();
    expect(result.current.offline).toBe(true);
    expect(result.current.get('A')).toBe('error');
    expect(result.current.get('B')).toEqual([]);
    expect(result.current.savedAt('B')).toEqual(expect.any(Number));
  });

  it('refreshing lasts until every room has answered', async () => {
    const { server, fetch } = edtServer();
    server.events['/events_salle/A'] = [event('A')];
    const { result } = await renderHook(() => useRoomEvents('tok', ['A'], () => {}));
    await settle();
    let answer!: (r: Response) => void;
    fetch.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    let done!: Promise<void>;
    await act(async () => {
      done = result.current.refresh();
    });
    expect(result.current.refreshing).toBe(true);
    expect(result.current.get('A')).toEqual([event('A')]); // kept on screen meanwhile
    await act(async () => answer(new Response(JSON.stringify({ results: [] }))));
    await act(() => done);
    expect(result.current.refreshing).toBe(false);
    expect(result.current.get('A')).toEqual([]);
  });

  it('without the option, nothing is saved nor read', async () => {
    const { server } = edtServer();
    await saveOfflineRoom('A', [event('Vieux', '2099-01-05T08:00:00+01:00', '2099-01-05T10:00:00+01:00')], ['A']);
    server.offline = true;
    const { result } = await renderHook(() => useRoomEvents('tok', ['A'], () => {}));
    await settle();
    expect(result.current.get('A')).toBe('error');
  });
});
