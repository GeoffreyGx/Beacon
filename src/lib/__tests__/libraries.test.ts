import { setLang } from '../../../tests/i18n';
import { headersOf, json, mockFetch } from '../../../tests/helpers';
import { t } from '../i18n';
import { fetchLibrary, hoursLabel, type LibraryStatus } from '../libraries';
import { shortDayLabel } from '../time';

const live = (status: object, liveAttendance: object | null = null) => ({ data: { status, liveAttendance } });

describe('fetchLibrary', () => {
  it('reads the opening status and occupancy', async () => {
    const fetch = mockFetch(() =>
      json(live({ isOpen: true, closingAt: '2026-11-30 19:00:00' }, { occupancy: 41.6, flow: 'MODERATE' }), {
        headers: { ETag: '"v1"' },
      }),
    );
    await expect(fetchLibrary('bu-agroparc')).resolves.toEqual({
      open: true,
      occupancy: 42,
      flow: 'MODERATE',
      opensAt: null,
      closesAt: '2026-11-30 19:00:00',
    });
    expect(fetch.mock.calls[0][0]).toBe('https://api.affluences.com/app/v4/sites/bu-agroparc/live-data');
    expect(headersOf(fetch.mock.calls[0][1])).toMatchObject({ 'x-service-name': 'website', 'accept-language': 'en' });
  });

  it('sends the ETag back and reuses the cached value on 304', async () => {
    mockFetch(() => json(live({ isOpen: false, openingAt: '2026-12-01 07:45:00' }), { headers: { ETag: '"v2"' } }));
    const first = await fetchLibrary('bu-maurice-agulhon');
    const fetch = mockFetch(() => new Response(null, { status: 304 }));
    await expect(fetchLibrary('bu-maurice-agulhon')).resolves.toEqual(first);
    expect(headersOf(fetch.mock.calls[0][1])['if-none-match']).toBe('"v2"');
  });

  it('ignores unknown flows and invalid occupancy', async () => {
    mockFetch(() => json(live({ isOpen: true }, { occupancy: 'n/a', flow: 'CHAOS' })));
    await expect(fetchLibrary('x')).resolves.toMatchObject({ occupancy: null, flow: null });
    mockFetch(() => json({}));
    await expect(fetchLibrary('y')).resolves.toEqual({ open: false, occupancy: null, flow: null, opensAt: null, closesAt: null });
  });

  it('throws on errors (a 304 without a cached value too)', async () => {
    mockFetch(() => new Response('', { status: 429 }));
    await expect(fetchLibrary('z')).rejects.toThrow('HTTP 429');
    mockFetch(() => new Response(null, { status: 304 }));
    await expect(fetchLibrary('never-fetched')).rejects.toThrow('HTTP 304');
  });
});

describe('hoursLabel', () => {
  const closed = (opensAt: string | null): LibraryStatus => ({
    open: false,
    occupancy: null,
    flow: null,
    opensAt,
    closesAt: null,
  });

  beforeEach(async () => {
    await setLang('fr');
    jest.useFakeTimers({ now: new Date('2026-11-30T09:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
  });

  it('open: closing time', () => {
    expect(hoursLabel({ ...closed(null), open: true, closesAt: '2026-11-30 19:00:00' })).toBe(
      t('library.closesAt', { time: '19:00' }),
    );
    expect(hoursLabel({ ...closed(null), open: true })).toBe(t('library.open'));
  });

  it('closed: next opening today, tomorrow or later', () => {
    expect(hoursLabel(closed('2026-11-30 13:30:00'))).toBe(t('library.opensToday', { time: '13:30' }));
    expect(hoursLabel(closed('2026-12-01T07:45:00'))).toBe(t('library.opensTomorrow', { time: '07:45' }));
    expect(hoursLabel(closed('2026-12-03 08:00:00'))).toBe(
      t('library.opensOn', { day: shortDayLabel('2026-12-03'), time: '08:00' }),
    );
    expect(hoursLabel(closed(null))).toBe(t('library.closed'));
  });
});
