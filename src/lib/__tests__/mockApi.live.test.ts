// End-to-end check of the mock API (tests/mock-api/) with the app's own clients and real HTTP requests:
//   npm run mock:api          (in another terminal)
//   npm run test:mock-api     (MOCK_API_URL=http://localhost:3001 by default)
// Skipped in the normal test run (no MOCK_API_URL).
import { casTicket, InvalidCredentialsError } from '../casLogin';
import { CAS_SERVICE, edt, IcsUnavailableError, UnauthorizedError } from '../edt';
import { diffEvents } from '../edtDiff';
import { parseIcs } from '../ics';
import { fetchMobileCard } from '../mobileCard';
import { setMockApi } from '../mockApi';
import { addDays, mondayOf, parisParts, todayKey } from '../time';

const URL = process.env.MOCK_API_URL;
const describeLive = URL ? describe : describe.skip;
const ACCOUNT = { username: 'etudiant.mock', password: 'motdepasse' };

describeLive(`mock API at ${URL}`, () => {
  beforeEach(async () => {
    // Real requests: Node's fetch (from tests/environment.js), not Expo's native stub.
    globalThis.fetch = (globalThis as { __nodeFetch?: typeof fetch }).__nodeFetch!;
    await setMockApi(URL!);
  });

  it('CAS login and the timetable API', async () => {
    const ticket = await casTicket(CAS_SERVICE, ACCOUNT.username, ACCOUNT.password);
    expect(ticket).toMatch(/^ST-MOCK-/);
    const { token, user } = await edt.exchangeTicket(ticket);
    expect(user.name).toBe('Étudiant Mock');
    await expect(edt.isTokenValid(token)).resolves.toBe(true);

    const favoris = await edt.getFavoris(token);
    expect(favoris.map((f) => [f.id, f.defaut])).toEqual([
      [1, true],
      [2, false],
    ]);

    // Classes from last week to in two weeks, at the expected Paris times.
    const { events, hashUrl } = await edt.getFavoriEvents(token, 1);
    const monday = mondayOf(todayKey());
    const firstThisWeek = events.find((e) => parisParts(new Date(e.start)).day === monday)!;
    expect(parisParts(new Date(firstThisWeek.start)).minutes).toBe(8 * 60 + 30);
    expect(firstThisWeek.type).toBe('CM');
    expect(events.some((e) => parisParts(new Date(e.start)).day === addDays(monday, -7))).toBe(true);
    expect(events.some((e) => e.title.startsWith('Temps de déplacement'))).toBe(true);
    expect(events.some((e) => e.title.startsWith('Férié'))).toBe(true);
    expect((await edt.getPersonalEvents(token)).events).toHaveLength(events.length);

    // The ICS export (no token) has the same classes, cancelled ones aside: no difference once normalized.
    const ics = parseIcs(await edt.getIcs(hashUrl!));
    expect(ics.events.length).toBeGreaterThan(10);
    expect(ics.validUntil).toBeGreaterThan(Date.now());
    expect(diffEvents(events, Date.now(), ics.events)).toEqual([]);
    await expect(edt.getIcs('def50200unknown000000000')).rejects.toBeInstanceOf(IcsUnavailableError);

    const campuses = await edt.getSalles(token);
    expect(campuses.map((c) => c.letter)).toEqual(['CERI', 'Centre-ville', 'IUT', 'Agrosciences']);
    const room = campuses[0].names[0];
    const roomEvents = await edt.getRoomEvents(token, room.code);
    expect(roomEvents.length).toBeGreaterThan(10);
    expect(roomEvents.every((e) => e.title.includes(`Salle : ${room.name}`))).toBe(true);
    await expect(edt.getRoomEvents(token, 'NOPE')).resolves.toEqual([]);
    await expect(edt.getFavoriEvents(token, 99)).rejects.toThrow('404 Not Found');
    await expect(edt.getFavoris('undefined')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('CAS rejects the test wrong password', async () => {
    await expect(casTicket(CAS_SERVICE, ACCOUNT.username, 'wrong')).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('student card', async () => {
    const card = await fetchMobileCard(ACCOUNT);
    expect([...card.card.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]); // PNG
    expect(card.barcode.length).toBeGreaterThan(100);
  });

  it('Izly: login, balance, history, counters, QR code', async () => {
    const izly = require('../izly') as typeof import('../izly');
    await expect(izly.izlySignIn({ username: 'etudiant.mock@izly', password: '000000' })).rejects.toBeInstanceOf(
      izly.IzlyInvalidCredentialsError,
    );
    await izly.izlySignIn({ username: 'etudiant.mock@izly', password: '123456' });

    await expect(izly.fetchIzlyBalance()).resolves.toMatchObject({ amount: 12.3 });
    const ops = await izly.fetchIzlyOperations();
    expect(ops).toHaveLength(6);
    expect(ops[0]).toMatchObject({ kind: 'payment', day: todayKey(), amount: -3.3, status: 'success' });
    expect(ops.map((o) => o.status)).toContain('refunded');
    expect((await izly.fetchIzlyCounters()).map((c) => c.label)).toEqual(['Crédit Izly', 'Repas à tarif social']);

    const qr = await izly.createIzlyQrCode();
    expect(qr.uri).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    expect(qr.validUntil! - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(qr.validUntil! - Date.now()).toBeLessThan(6 * 60_000);
  });
});
