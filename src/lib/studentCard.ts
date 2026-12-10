// Digital student card. The university's mobile backend renders the card and its
// barcode as images (mobileCard.ts), fetched headlessly with the saved CAS
// credentials or, without them, with a ticket from the CAS login WebView
// (components/CardLogin.tsx). Both images are cached as files in the app's
// document directory so the card shows offline; the small index lives in SecureStore.
import { File, Paths } from 'expo-file-system';
import { InvalidCredentialsError } from './casLogin';
import { getCredentials } from './credentials';
import { demoImages, isDemo } from './demo';
import { fetchMobileCard, fetchMobileCardWithTicket, type MobileCard } from './mobileCard';
import { getJson, removeItem, setJson } from './storage';
import { createStore } from './store';

/** What is saved: image file names in the document directory. */
type StoredCard = { card: string; barcode: string; hasPatch: boolean; fetchedAt: number };

export type StudentCard = {
  /** file:// URI of the card image. */
  cardUri: string;
  /** file:// URI of the barcode image. */
  barcodeUri: string;
  /** `hasPatch` from the backend (meaning unknown; kept for later). */
  hasPatch: boolean;
  fetchedAt: number;
};

const KEY = 'student_card_v2';
/** Cache of the previous (ENT-based) card: text fields + photo. Removed on first load. */
const LEGACY_KEY = 'student_card';
const LEGACY_PHOTO = 'student-photo.jpg';
const EXTENSIONS = ['jpg', 'png', 'gif', 'webp'] as const;

type CardState = {
  /** undefined until the cache has been read. */
  card: StudentCard | null | undefined;
  refreshing: boolean;
  error: string | null;
  /** No usable saved credentials: the card can only be fetched through the CAS login page. */
  needsLogin: boolean;
};

const store = createStore<CardState>({ card: undefined, refreshing: false, error: null, needsLogin: false });

/** Card, refresh state and errors, shared by every screen. */
export const useStudentCard = store.useValue;
export const studentCardState = store.get;

/** Bumped on logout so in-flight fetches don't bring the card back. */
let generation = 0;
let loading: Promise<void> | null = null;
let refreshing: Promise<void> | null = null;

function extension(b: Uint8Array): (typeof EXTENSIONS)[number] {
  if (b[0] === 0x89) return 'png';
  if (b[0] === 0x47) return 'gif';
  if (b[0] === 0x52) return 'webp';
  return 'jpg';
}

const imageFile = (name: string) => new File(Paths.document, name);

function deleteFile(name: string) {
  try {
    const file = imageFile(name);
    if (file.exists) file.delete();
  } catch {
    // Not there, or storage unavailable.
  }
}

/** Card with its file URIs resolved for display, or null if a file is missing. */
function forDisplay(stored: StoredCard): StudentCard | null {
  // The document directory path can change between app updates on iOS: resolve it again.
  const card = imageFile(stored.card);
  const barcode = imageFile(stored.barcode);
  if (!card.exists || !barcode.exists) return null;
  // `v` busts the image cache: the file names stay the same across refreshes.
  const v = `?v=${stored.fetchedAt}`;
  return { cardUri: card.uri + v, barcodeUri: barcode.uri + v, hasPatch: stored.hasPatch, fetchedAt: stored.fetchedAt };
}

async function removeLegacyCache() {
  try {
    await removeItem(LEGACY_KEY);
  } catch {}
  deleteFile(LEGACY_PHOTO);
}

/** Reads the cached card into the store (once). */
export function loadStudentCard(): Promise<void> {
  loading ??= (async () => {
    void removeLegacyCache();
    let card: StudentCard | null = null;
    try {
      const stored = await getJson<StoredCard>(KEY);
      card = stored ? forDisplay(stored) : null;
    } catch {}
    if (store.get().card === undefined) store.set({ card });
  })();
  return loading;
}

/** Writes `bytes` as `<base>.<ext>` (removing other extensions) and returns the file name. */
async function writeImage(base: string, bytes: Uint8Array): Promise<string> {
  const ext = extension(bytes);
  for (const other of EXTENSIONS) if (other !== ext) deleteFile(`${base}.${other}`);
  const name = `${base}.${ext}`;
  await imageFile(name).write(bytes);
  return name;
}

async function saveStudentCard(data: MobileCard, gen: number): Promise<void> {
  // Logged out meanwhile: never write the previous user's card back to disk.
  if (gen !== generation) return;
  const stored: StoredCard = {
    card: await writeImage('student-card', data.card),
    barcode: await writeImage('student-barcode', data.barcode),
    hasPatch: data.hasPatch,
    fetchedAt: Date.now(),
  };
  if (gen !== generation) return;
  await setJson(KEY, stored);
  if (gen !== generation) return;
  store.set({ card: forDisplay(stored), needsLogin: false });
}

/** Runs a fetch with the shared refresh state; concurrent calls share one fetch. */
function run(fetchCard: () => Promise<MobileCard | null>): Promise<void> {
  refreshing ??= (async () => {
    const gen = generation;
    store.set({ refreshing: true, error: null });
    try {
      const data = await fetchCard();
      if (data) await saveStudentCard(data, gen);
    } catch (e) {
      if (gen !== generation) return;
      if (e instanceof InvalidCredentialsError) store.set({ needsLogin: true });
      else store.set({ error: e instanceof Error ? e.message : String(e) });
    } finally {
      refreshing = null;
      if (gen === generation) store.set({ refreshing: false });
    }
  })();
  return refreshing;
}

/**
 * Fetches the card in the background with the saved CAS credentials. Without
 * usable credentials it sets `needsLogin` (the card screen then offers the CAS
 * login page).
 */
export function refreshStudentCard(): Promise<void> {
  return run(async () => {
    // Demo mode: the bundled "DEMO" card, nothing is fetched or saved.
    if (await isDemo()) {
      store.set({
        card: { cardUri: demoImages.card(), barcodeUri: demoImages.barcode(), hasPatch: false, fetchedAt: Date.now() },
        needsLogin: false,
      });
      return null;
    }
    const creds = await getCredentials();
    if (creds) return fetchMobileCard(creds);
    store.set({ needsLogin: true });
    return null;
  });
}

/** Fetches the card with a CAS ticket for the backend-mobile service (from the login WebView). */
export function refreshStudentCardWithTicket(ticket: string): Promise<void> {
  return run(() => fetchMobileCardWithTicket(ticket));
}

/** Removes the cached card (on logout). */
export async function clearStudentCard() {
  generation++;
  loading = Promise.resolve();
  store.set({ card: null, refreshing: false, error: null, needsLogin: false });
  await removeItem(KEY);
  for (const base of ['student-card', 'student-barcode']) for (const ext of EXTENSIONS) deleteFile(`${base}.${ext}`);
  await removeLegacyCache();
}
