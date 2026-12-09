import { __files } from 'expo-file-system';
import { event, favori } from '../../../tests/edtServer';
import {
  clearOfflineData,
  readOfflineRoom,
  readOfflineRoomList,
  readOfflineTimetables,
  saveOfflineFavoris,
  saveOfflineRoom,
  saveOfflineRoomList,
  saveOfflineTimetable,
} from '../offlineCache';

const TIMETABLE = 'file:///document/offline-timetable.json';
const ROOMS = 'file:///document/offline-rooms.json';
const LIST = 'file:///document/offline-room-list.json';

describe('offline timetables', () => {
  it('is empty without a file, or with a corrupt or outdated one', async () => {
    expect(await readOfflineTimetables()).toEqual({ favoris: null, timetables: {} });
    __files.set(TIMETABLE, new TextEncoder().encode('{oops'));
    expect(await readOfflineTimetables()).toEqual({ favoris: null, timetables: {} });
    __files.set(TIMETABLE, new TextEncoder().encode('{"version":0,"favoris":null,"timetables":{}}'));
    expect(await readOfflineTimetables()).toEqual({ favoris: null, timetables: {} });
  });

  it('keeps the favoris and the 3 timetables saved last', async () => {
    await saveOfflineFavoris([favori(1, true)], 100);
    await saveOfflineTimetable(1, [event('Un')], 1);
    await saveOfflineTimetable(2, [event('Deux')], 2);
    await saveOfflineTimetable(3, [event('Trois')], 3);
    await saveOfflineTimetable(1, [event('Un bis')], 4);
    await saveOfflineTimetable(-1, [event('Perso')], 5);
    const saved = await readOfflineTimetables();
    expect(saved.favoris).toEqual({ savedAt: 100, data: [favori(1, true)] });
    expect(Object.keys(saved.timetables).sort()).toEqual(['-1', '1', '3']);
    expect(saved.timetables[1]).toEqual({ savedAt: 4, data: [event('Un bis')] });
  });

  it('saves in order when saves overlap', async () => {
    await Promise.all([saveOfflineTimetable(1, [event('Un')], 1), saveOfflineFavoris([favori(2)], 2)]);
    const saved = await readOfflineTimetables();
    expect(saved.favoris?.data).toEqual([favori(2)]);
    expect(saved.timetables[1]?.data).toEqual([event('Un')]);
  });
});

describe('offline rooms', () => {
  const NOW = Date.parse('2026-12-09T12:00:00+01:00');

  it('keeps only the pinned rooms, without their past', async () => {
    const past = event('Passé', '2026-12-01T08:00:00+01:00', '2026-12-01T10:00:00+01:00');
    const today = event('Ce matin', '2026-12-09T08:00:00+01:00', '2026-12-09T10:00:00+01:00');
    await saveOfflineRoom('A', [past, today], ['A', 'B'], NOW);
    await saveOfflineRoom('B', [today], ['A', 'B'], NOW);
    expect(await readOfflineRoom('A')).toEqual({ savedAt: NOW, data: [today] });
    await saveOfflineRoom('C', [today], ['B', 'C'], NOW); // A unpinned
    expect(await readOfflineRoom('A')).toBeNull();
    expect(await readOfflineRoom('B')).not.toBeNull();
    expect(await readOfflineRoom('C')).not.toBeNull();
  });
});

test('room list', async () => {
  expect(await readOfflineRoomList()).toBeNull();
  const list = [{ letter: 'CERI', names: [{ name: 'S1', code: 'S1', searchString: 's1' }] }];
  await saveOfflineRoomList(list, 42);
  expect(await readOfflineRoomList()).toEqual({ savedAt: 42, data: list });
});

test('clearOfflineData deletes every file', async () => {
  await saveOfflineTimetable(1, [event('Un')]);
  await saveOfflineRoom('A', [], ['A']);
  await saveOfflineRoomList([]);
  expect(__files.has(TIMETABLE) && __files.has(ROOMS) && __files.has(LIST)).toBe(true);
  await clearOfflineData();
  expect(__files.has(TIMETABLE) || __files.has(ROOMS) || __files.has(LIST)).toBe(false);
  expect(await readOfflineTimetables()).toEqual({ favoris: null, timetables: {} });
});
