import { act, renderHook } from '@testing-library/react-native';
import type { Favori, RoomEvent } from '../edt-core';
import { flush, freshModule } from '../../../tests/helpers';

const NOW = Date.UTC(2026, 11, 7, 7);
const DAY = 86_400_000;
const HASH = 'def50200aaaaaaaaaaaaaaaaaaaaaaaa';
const HASH2 = 'def50200bbbbbbbbbbbbbbbbbbbbbbbb';

/** One base time for every event (whole minutes, like the exports). */
const BASE = Math.floor(Date.now() / 60_000) * 60_000;

function event(days: number, hour: number, subject: string, room = 'S1'): RoomEvent {
  const start = BASE + days * DAY + hour * 3_600_000;
  return {
    start: new Date(start).toISOString(),
    end: new Date(start + 3_600_000).toISOString(),
    title: `Matière : ${subject}\nSalle : ${room}\nType : CM\n`,
    type: 'CM',
    code: null,
    memo: null,
    favori: '',
  };
}
const favori = (id: number, defaut = false): Favori => ({
  id,
  name: `Favori ${id}`,
  defaut,
  saPromo: false,
  createdAt: { date: '', timezone: 'Europe/Paris' },
});

const load = () =>
  freshModule(() => ({
    watch: require('../edtWatch') as typeof import('../edtWatch'),
    history: require('../edtHistory') as typeof import('../edtHistory'),
    changes: require('../edtChanges') as typeof import('../edtChanges'),
  }));

describe('export link', () => {
  it('is replaced only when needed: other timetable, refused, outdated or old', () => {
    const { linkNeedsReplacing } = load().watch;
    const link = { favoriKey: 1, hashUrl: HASH, savedAt: NOW, validUntil: NOW + 30 * DAY };
    expect(linkNeedsReplacing(link, 1, NOW + DAY)).toBe(false);
    expect(linkNeedsReplacing(null, 1, NOW)).toBe(true);
    expect(linkNeedsReplacing(link, 2, NOW)).toBe(true);
    expect(linkNeedsReplacing({ ...link, broken: true }, 1, NOW)).toBe(true);
    expect(linkNeedsReplacing(link, 1, NOW + 30 * DAY)).toBe(true);
    expect(linkNeedsReplacing({ ...link, validUntil: null }, 1, NOW + 31 * DAY)).toBe(true);
  });

  it('keeps the first hashUrl (they change on every load) and records the export state', async () => {
    const { watch } = load();
    expect(await watch.offerWatchLink(1, HASH)).toBe(true);
    expect(await watch.offerWatchLink(1, HASH2)).toBe(false);
    expect(await watch.offerWatchLink(1, null)).toBe(false);
    expect((await watch.getWatchLink())?.hashUrl).toBe(HASH);

    await watch.updateWatchLink({ hashUrl: HASH, broken: true });
    expect(await watch.offerWatchLink(1, HASH2)).toBe(true);
    // An update for a link that was replaced meanwhile is ignored.
    await watch.updateWatchLink({ hashUrl: HASH, validUntil: 1 });
    expect(await watch.getWatchLink()).toMatchObject({ favoriKey: 1, hashUrl: HASH2, validUntil: null });
    expect(await watch.offerWatchLink(2, HASH)).toBe(true);
    expect((await watch.getWatchLink())?.favoriKey).toBe(2);
  });
});

describe('watched timetable', () => {
  it('is the saved choice while it exists, else the one shown', () => {
    const { resolveWatchKey, NO_FAVORI } = load().watch;
    const favoris = [favori(1, true), favori(2)];
    expect(resolveWatchKey(undefined, favoris, 1)).toBeNull();
    expect(resolveWatchKey(null, null, 1)).toBeNull();
    expect(resolveWatchKey(null, favoris, 1)).toBe(1);
    expect(resolveWatchKey(2, favoris, 1)).toBe(2);
    expect(resolveWatchKey(3, favoris, 1)).toBe(1); // deleted favori
    expect(resolveWatchKey(null, [], NO_FAVORI)).toBe(NO_FAVORI);
  });

  it('saves the choice in the prefs', async () => {
    const { watch } = load();
    await watch.loadWatchPref();
    const { result } = await renderHook(() => watch.useWatchState());
    expect(result.current.pref).toBeNull();
    await act(() => watch.setWatchedTimetable(2));
    expect(result.current.pref).toBe(2);

    // Read back at the next launch; forgotten on sign-out.
    const next = load().watch;
    await next.loadWatchPref();
    const { result: after } = await renderHook(() => next.useWatchState());
    expect(after.current.pref).toBe(2);
    await act(() => next.resetWatch());
    expect(after.current.pref).toBeNull();
    const last = load().watch;
    await last.loadWatchPref();
    const { result: final } = await renderHook(() => last.useWatchState());
    expect(final.current.pref).toBeNull();
  });
});

describe('foreground loads (edtChanges) and the history', () => {
  it('records changes between two loads of the watched timetable, and offers its link', async () => {
    const { changes, history, watch } = load();
    const v1 = [event(1, 8, 'Maths'), event(2, 9, 'Réseaux')];
    await changes.timetableLoaded(1, { events: v1, hashUrl: HASH });
    expect(await watch.getWatchLink()).toMatchObject({ favoriKey: 1, hashUrl: HASH });

    const { result } = await renderHook(() => history.useChangeHistory());
    await flush();
    expect(result.current).toMatchObject({ loaded: true, entries: [], unread: false });

    // Same timetable: nothing new. Then Réseaux moves to S5.
    await act(() => changes.timetableLoaded(1, { events: v1, hashUrl: HASH2 }));
    expect(result.current.entries).toEqual([]);
    await act(() => changes.timetableLoaded(1, { events: [v1[0], event(2, 9, 'Réseaux', 'S5')], hashUrl: null }));
    expect(result.current.entries).toHaveLength(1);
    expect(result.current.entries[0].changes.map((c) => c.kind)).toEqual(['moved']);
    expect(result.current.unread).toBe(true);

    // Another timetable: a new baseline, not a change.
    await act(() => changes.timetableLoaded(2, { events: [event(3, 9, 'Chimie')], hashUrl: HASH2 }));
    expect(result.current.entries).toHaveLength(1);

    await act(() => history.markChangesViewed());
    expect(result.current.unread).toBe(false);
    await act(() => history.clearChangeHistory());
    expect(result.current.entries).toEqual([]);
  });

  it('keeps at most 50 entries, newest first, and drops them after 90 days', async () => {
    const { history } = load();
    const change = [{ kind: 'added' as const, event: event(1, 8, 'Maths') }];
    for (let i = 0; i < 55; i++) await history.addChanges(change, NOW + i);
    await history.reloadChangeHistory();
    const { result } = await renderHook(() => history.useChangeHistory());
    expect(result.current.entries).toHaveLength(50);
    expect(result.current.entries[0].at).toBe(NOW + 54);

    await history.addChanges(change, NOW + 91 * DAY);
    await act(() => history.reloadChangeHistory());
    expect(result.current.entries.map((e) => e.at)).toEqual([NOW + 91 * DAY]);
  });

  it('is deleted on sign-out', async () => {
    const { history } = load();
    await history.addChanges([{ kind: 'added', event: event(1, 8, 'Maths') }]);
    history.deleteChangeHistory();
    await history.reloadChangeHistory();
    const { result } = await renderHook(() => history.useChangeHistory());
    expect(result.current.entries).toEqual([]);
  });
});
