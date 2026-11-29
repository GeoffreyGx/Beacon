import { __files as disk } from 'expo-file-system';
import { __store as keychain } from 'expo-secure-store';
import { flush, freshModule } from '../../../tests/helpers';

jest.mock('../mobileCard', () => ({ fetchMobileCard: jest.fn(), fetchMobileCardWithTicket: jest.fn() }));

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6, 7, 8]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

function load() {
  return freshModule(() => {
    const api = require('../mobileCard') as { fetchMobileCard: jest.Mock; fetchMobileCardWithTicket: jest.Mock };
    const { InvalidCredentialsError } = require('../casLogin') as typeof import('../casLogin');
    return { ...(require('../studentCard') as typeof import('../studentCard')), api, InvalidCredentialsError };
  });
}
const docs = () => [...disk.keys()].map((k) => k.replace('file:///document/', '')).sort();

test('fetches the card with the saved credentials and caches both images as files', async () => {
  jest.useFakeTimers({ now: 1_800_000_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
  keychain.set('cas_credentials', JSON.stringify({ username: 'u', password: 'p' }));
  const m = load();
  m.api.fetchMobileCard.mockResolvedValue({ card: PNG, barcode: JPEG, hasPatch: false });
  await m.refreshStudentCard();
  expect(m.api.fetchMobileCard).toHaveBeenCalledWith({ username: 'u', password: 'p' });
  expect(docs()).toEqual(['student-barcode.jpg', 'student-card.png']);
  expect(m.studentCardState()).toMatchObject({
    refreshing: false,
    error: null,
    card: {
      cardUri: 'file:///document/student-card.png?v=1800000000000',
      barcodeUri: 'file:///document/student-barcode.jpg?v=1800000000000',
    },
  });

  // Offline on the next launch: the cached card shows.
  const next = load();
  await next.loadStudentCard();
  expect(next.studentCardState().card?.cardUri).toContain('student-card.png');
});

test('without saved credentials, asks for the CAS login page; a ticket from it fetches the card', async () => {
  const m = load();
  await m.refreshStudentCard();
  expect(m.studentCardState().needsLogin).toBe(true);
  m.api.fetchMobileCardWithTicket.mockResolvedValue({ card: JPEG, barcode: PNG, hasPatch: true });
  await m.refreshStudentCardWithTicket('ST-1');
  expect(m.studentCardState()).toMatchObject({ needsLogin: false, card: { hasPatch: true } });
});

test('rejected credentials → login needed; other errors are shown', async () => {
  keychain.set('cas_credentials', JSON.stringify({ username: 'u', password: 'p' }));
  const m = load();
  m.api.fetchMobileCard.mockRejectedValueOnce(new m.InvalidCredentialsError('bad'));
  await m.refreshStudentCard();
  expect(m.studentCardState()).toMatchObject({ needsLogin: true, error: null });
  m.api.fetchMobileCard.mockRejectedValueOnce(new Error('card: HTTP 500'));
  await m.refreshStudentCard();
  expect(m.studentCardState().error).toBe('card: HTTP 500');
});

test('a new image format replaces the old file', async () => {
  keychain.set('cas_credentials', JSON.stringify({ username: 'u', password: 'p' }));
  const m = load();
  m.api.fetchMobileCard.mockResolvedValue({ card: PNG, barcode: PNG, hasPatch: false });
  await m.refreshStudentCard();
  m.api.fetchMobileCard.mockResolvedValue({ card: JPEG, barcode: PNG, hasPatch: false });
  await m.refreshStudentCard();
  expect(docs()).toEqual(['student-barcode.png', 'student-card.jpg']);
});

test('logging out removes the card, even if a fetch finishes afterwards', async () => {
  keychain.set('cas_credentials', JSON.stringify({ username: 'u', password: 'p' }));
  const m = load();
  let finish!: (v: unknown) => void;
  m.api.fetchMobileCard.mockReturnValue(new Promise((r) => (finish = r)));
  const pending = m.refreshStudentCard();
  await flush();
  await m.clearStudentCard();
  finish({ card: PNG, barcode: PNG, hasPatch: false });
  await pending;
  expect(m.studentCardState().card).toBeNull();
  expect(docs()).toEqual([]);
  expect(keychain.has('student_card_v2')).toBe(false);
});

test('removes the cache of the previous (ENT) card on first load', async () => {
  keychain.set('student_card', '{"name":"x"}');
  disk.set('file:///document/student-photo.jpg', JPEG);
  const m = load();
  await m.loadStudentCard();
  await flush();
  expect(keychain.has('student_card')).toBe(false);
  expect(docs()).toEqual([]);
  expect(m.studentCardState().card).toBeNull();
});
