import { json, mockFetch } from '../../../tests/helpers';
import {
  attendancePercent,
  campusOfRoom,
  fetchAttendance,
  isRestoOpen,
  RESTO_AGROPARC,
  RESTO_CENTRE_VILLE,
  restoForCampus,
  spansLunch,
} from '../crous';
import { parisEpoch } from '../time';

test('isRestoOpen: weekdays 11:30–13:30, Paris time', () => {
  expect(isRestoOpen(parisEpoch('2026-11-30', 11 * 60 + 29))).toBe(false);
  expect(isRestoOpen(parisEpoch('2026-11-30', 11 * 60 + 30))).toBe(true);
  expect(isRestoOpen(parisEpoch('2026-11-30', 13 * 60 + 29))).toBe(true);
  expect(isRestoOpen(parisEpoch('2026-11-30', 13 * 60 + 30))).toBe(false);
  expect(isRestoOpen(parisEpoch('2026-12-04', 12 * 60))).toBe(true); // Friday
  expect(isRestoOpen(parisEpoch('2026-12-05', 12 * 60))).toBe(false); // Saturday
  expect(isRestoOpen(parisEpoch('2026-12-06', 12 * 60))).toBe(false); // Sunday
});

test('spansLunch', () => {
  expect(spansLunch(10 * 60, 14 * 60)).toBe(true);
  expect(spansLunch(13 * 60, 13 * 60 + 15)).toBe(true);
  expect(spansLunch(10 * 60, 11 * 60 + 30)).toBe(false);
  expect(spansLunch(13 * 60 + 30, 15 * 60)).toBe(false);
});

test('restoForCampus', () => {
  expect(restoForCampus('Centre-ville')).toBe(RESTO_CENTRE_VILLE);
  expect(restoForCampus('CENTRE VILLE')).toBe(RESTO_CENTRE_VILLE);
  expect(restoForCampus('CERI')).toBe(RESTO_AGROPARC);
  expect(restoForCampus(null)).toBe(RESTO_AGROPARC);
});

describe('fetchAttendance', () => {
  it('reads the Crous screen data', async () => {
    const fetch = mockFetch(() =>
      json({
        donneesAJour: true,
        majLe: '28/11 12:01',
        lieux: [{ libelle: 'RESTAURANT AGROPARC', repas: '412', jauge: 800, depassement: false }],
      }),
    );
    const a = await fetchAttendance(RESTO_AGROPARC);
    expect(a).toEqual({
      name: 'RESTAURANT AGROPARC',
      count: 412,
      capacity: 800,
      full: false,
      upToDate: true,
      updatedAt: '28/11 12:01',
    });
    expect(attendancePercent(a)).toBe(52);
    expect(fetch.mock.calls[0][0]).toBe(`https://restos.lescrous.fr/api/ecran/${RESTO_AGROPARC}`);
  });

  it('handles missing capacity, stale data and going over capacity', async () => {
    mockFetch(() => json({ donneesAJour: false, lieux: [{ repas: 'x', jauge: 0, depassement: 1 }] }));
    const a = await fetchAttendance(RESTO_AGROPARC);
    expect(a).toMatchObject({ name: 'Restaurant', count: 0, capacity: null, full: true, upToDate: false, updatedAt: '' });
    expect(attendancePercent(a)).toBeNull();
    expect(attendancePercent({ ...a, count: 900, capacity: 800 })).toBe(100);
  });

  it('throws on HTTP errors and empty answers', async () => {
    mockFetch(() => new Response('', { status: 502 }));
    await expect(fetchAttendance(RESTO_AGROPARC)).rejects.toThrow('HTTP 502');
    mockFetch(() => json({ lieux: [] }));
    await expect(fetchAttendance(RESTO_AGROPARC)).rejects.toThrow();
  });
});

describe('campusOfRoom', () => {
  const salles = {
    results: [
      {
        letter: 'Agroparc',
        names: [
          { name: 'S2', code: '1', searchString: '' },
          { name: 'S2 CERI', code: '2', searchString: '' },
        ],
      },
      {
        letter: 'Centre-ville',
        names: [
          { name: 'Amphi AT03', code: '3', searchString: '' },
          { name: '', code: '4', searchString: '' },
        ],
      },
    ],
  };

  it('finds the campus of the longest room name in the field, fetching the list once per token', async () => {
    const fetch = mockFetch(() => json(salles));
    await expect(campusOfRoom('tok', 'Salle : AMPHI AT03')).resolves.toBe('Centre-ville');
    await expect(campusOfRoom('tok', 'S2 CERI')).resolves.toBe('Agroparc');
    await expect(campusOfRoom('tok', 'Visio')).resolves.toBeNull();
    await expect(campusOfRoom('tok', '  ')).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('retries the room list after a failure', async () => {
    mockFetch(() => new Response('', { status: 500 }));
    await expect(campusOfRoom('tok2', 'S2')).rejects.toThrow();
    mockFetch(() => json(salles));
    await expect(campusOfRoom('tok2', 'S2')).resolves.toBe('Agroparc');
  });
});
