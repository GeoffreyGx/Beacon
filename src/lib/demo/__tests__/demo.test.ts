import { renderHook } from '@testing-library/react-native';
import { Image } from 'react-native';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule, mockFetch } from '../../../../tests/helpers';
import {
  demoFavoris,
  demoIzlyBalance,
  demoIzlyCounters,
  demoIzlyOperations,
  demoPersonalEvents,
  demoRoomEvents,
  demoSalles,
} from '../data';
import { parisParts, weekday } from '../../time';
import { sortOperations } from '../../izly/parse';

const TODAY = '2026-12-02'; // a Wednesday

// Jest has no bundled assets: resolve each image module to a URI of its own. Keeps the function's own
// properties (expo-asset installs its source transformer through them).
const realResolve = Image.resolveAssetSource;
const writableImage = Image as { resolveAssetSource: typeof realResolve };
beforeEach(() => {
  writableImage.resolveAssetSource = Object.assign(
    (source: Parameters<typeof realResolve>[0]) => ({ uri: `asset:${JSON.stringify(source)}`, width: 1, height: 1, scale: 1 }),
    realResolve,
  );
});
afterEach(() => {
  writableImage.resolveAssetSource = realResolve;
});
const paris = (iso: string) => {
  const p = parisParts(new Date(iso));
  return `${p.day} ${String(Math.floor(p.minutes / 60)).padStart(2, '0')}:${String(p.minutes % 60).padStart(2, '0')}`;
};

describe('demo data', () => {
  it('builds four weeks of classes around today, in Paris time', () => {
    const events = demoPersonalEvents(1, TODAY);
    const days = events.map((e) => parisParts(new Date(e.start)).day);
    expect(days[0]).toBe('2026-11-23'); // Monday of last week
    expect(days.every((d) => d >= '2026-11-23' && d <= '2026-12-18')).toBe(true);
    // No class on weekends.
    expect(days.every((d) => weekday(d) >= 1 && weekday(d) <= 5)).toBe(true);
    // This Monday's first class starts at 08:30 Paris time.
    const monday = events.find((e) => parisParts(new Date(e.start)).day === '2026-11-30')!;
    expect(paris(monday.start)).toBe('2026-11-30 08:30');
    expect(monday.title).toContain('Matière : Algorithmique avancée');
    expect(monday.type).toBe('CM');
  });

  it('is DST-safe (a summer week still starts at 08:30 Paris time)', () => {
    const monday = demoPersonalEvents(1, '2026-06-10').find((e) => parisParts(new Date(e.start)).day === '2026-06-08')!;
    expect(paris(monday.start)).toBe('2026-06-08 08:30');
  });

  it('has a travel slot, an exam, a cancelled class next week and a holiday in two weeks', () => {
    const events = demoPersonalEvents(1, TODAY);
    expect(events.some((e) => e.title === 'Temps de déplacement\n')).toBe(true);
    expect(events.some((e) => e.type === 'Evaluation')).toBe(true);
    expect(events.filter((e) => e.type === 'Annulation').map((e) => parisParts(new Date(e.start)).day)).toEqual(['2026-12-10']);
    const holiday = events.find((e) => e.title.startsWith('Férié'))!;
    expect(paris(holiday.start)).toBe('2026-12-17 00:00');
    expect(paris(holiday.end)).toBe('2026-12-18 00:00');
    // No classes on the holiday.
    expect(events.filter((e) => parisParts(new Date(e.start)).day === '2026-12-17')).toEqual([holiday]);
  });

  it('gives each favori its own timetable', () => {
    expect(demoFavoris().map((f) => f.id)).toEqual([1, 2]);
    expect(demoFavoris().filter((f) => f.defaut)).toHaveLength(1);
    expect(demoPersonalEvents(2, TODAY).some((e) => e.title.includes('Apprentissage automatique'))).toBe(true);
    expect(demoPersonalEvents(1, TODAY).some((e) => e.title.includes('Apprentissage automatique'))).toBe(false);
  });

  it('has rooms with events this week and next, and none for unknown codes', () => {
    const rooms = demoSalles().flatMap((c) => c.names);
    expect(rooms.length).toBeGreaterThan(5);
    expect(new Set(rooms.map((r) => r.code)).size).toBe(rooms.length);
    const events = demoRoomEvents(rooms[0].code, TODAY);
    expect(events.length).toBeGreaterThan(10);
    expect(events.every((e) => e.title.includes(`Salle : ${rooms[0].name}`))).toBe(true);
    const days = events.map((e) => parisParts(new Date(e.start)).day);
    expect(days.every((d) => d >= '2026-11-30' && d <= '2026-12-11')).toBe(true);
    expect(demoRoomEvents('REAL-ROOM', TODAY)).toEqual([]);
  });

  it('has an Izly balance, counters and recent operations, newest first', () => {
    expect(demoIzlyBalance(new Date('2026-12-02T11:05:00Z'))).toEqual({
      amount: 12.3,
      asOf: '02/12/2026 à 12:05',
      fetchedAt: Date.parse('2026-12-02T11:05:00Z'),
    });
    expect(demoIzlyCounters().map((c) => c.value)).toEqual(['12,30 €', '2']);
    const ops = demoIzlyOperations(TODAY);
    expect(ops).toEqual(sortOperations(ops));
    expect(ops[0]).toMatchObject({ kind: 'payment', day: TODAY, amount: -3.3, status: 'success' });
    expect(ops.map((o) => o.status)).toContain('pending');
    expect(ops.map((o) => o.kind)).toContain('topup');
  });
});

describe('demo timetable client', () => {
  it('answers demo-token calls on the device and sends the others to the API', async () => {
    const { edt } = freshModule(() => require('../../edt') as typeof import('../../edt'));
    const { DEMO_TOKEN } = require('../index') as typeof import('../index');
    const fetch = mockFetch(() => new Response(JSON.stringify({ results: [{ id: 9 }] })));

    expect(await edt.getFavoris(DEMO_TOKEN)).toEqual(demoFavoris());
    expect((await edt.getSalles(DEMO_TOKEN)).length).toBe(demoSalles().length);
    expect((await edt.getFavoriEvents(DEMO_TOKEN, 2)).events.length).toBeGreaterThan(0);
    const { events, hashUrl } = await edt.getPersonalEvents(DEMO_TOKEN);
    expect(events.length).toBeGreaterThan(0);
    // Its ICS export is answered on the device too, with the same classes.
    expect(await edt.getIcs(hashUrl!)).toContain('BEGIN:VCALENDAR');
    const code = demoSalles()[0].names[0].code;
    expect((await edt.getRoomEvents(DEMO_TOKEN, code)).length).toBeGreaterThan(0);
    expect(await edt.isTokenValid(DEMO_TOKEN)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();

    expect(await edt.getFavoris('real-token')).toEqual([{ id: 9 }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0][0])).toBe('https://edt-api.univ-avignon.fr/api/users/favoris');
  });
});

describe('demo Izly account', () => {
  const load = () =>
    freshModule(() => ({
      ...(require('../../izly') as typeof import('../../izly')),
      session: require('../../izly/session') as typeof import('../../izly/session'),
    }));

  it('links without contacting Izly and answers from the demo data', async () => {
    const izly = load();
    const fetch = mockFetch(() => new Response('should not be called', { status: 500 }));
    await izly.linkDemoIzly();
    expect(JSON.parse(keychain.get('izly_credentials')!)).toEqual({ username: 'beacon-demo', password: '000000' });
    const { result } = await renderHook(() => izly.useIzlyLinked());
    await flush();
    expect(result.current).toBe(true);

    expect((await izly.fetchIzlyBalance()).amount).toBe(12.3);
    expect((await izly.fetchIzlyOperations()).length).toBeGreaterThan(0);
    expect((await izly.fetchIzlyCounters())[0].value).toBe('12,30 €');
    const qr = await izly.createIzlyQrCode();
    expect(qr.uri).toBeTruthy();
    expect(qr.validUntil).toBeGreaterThan(Date.now());
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never sends the demo account to Izly, even through the session code', async () => {
    const izly = load();
    const { session } = izly;
    const fetch = mockFetch(() => new Response('should not be called', { status: 500 }));
    await izly.linkDemoIzly();
    await expect(session.renewSession()).rejects.toBeInstanceOf(izly.IzlyNotSignedInError);
    await expect(izly.izlySignIn({ username: 'beacon-demo', password: '000000' })).rejects.toBeInstanceOf(
      izly.IzlyNotSignedInError,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('can be unlinked like a real account', async () => {
    const izly = load();
    mockFetch(() => new Response('', { status: 500 }));
    await izly.linkDemoIzly();
    await izly.clearIzly();
    expect(keychain.has('izly_credentials')).toBe(false);
    expect(await izly.getIzlyCredentials()).toBeNull();
  });
});

describe('demo student card', () => {
  it('shows the bundled card without fetching anything', async () => {
    keychain.set('edt_token', 'beacon-demo');
    const card = freshModule(() => require('../../studentCard') as typeof import('../../studentCard'));
    const fetch = mockFetch(() => new Response('', { status: 500 }));
    await card.refreshStudentCard();
    const state = card.studentCardState();
    expect(state.needsLogin).toBe(false);
    expect(state.error).toBeNull();
    expect(state.card?.cardUri).toBeTruthy();
    expect(state.card?.barcodeUri).toBeTruthy();
    expect(state.card?.cardUri).not.toBe(state.card?.barcodeUri);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('still asks for a login outside the demo', async () => {
    keychain.set('edt_token', 'real-token');
    const card = freshModule(() => require('../../studentCard') as typeof import('../../studentCard'));
    await card.refreshStudentCard();
    expect(card.studentCardState().needsLogin).toBe(true);
  });
});
