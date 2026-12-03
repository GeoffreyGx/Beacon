// Demo mode: the whole app without a university or Izly account, on fictional data (./data.ts). For App
// Review and for anyone who wants to try Beacon. Started from the onboarding ("Essayer la démo"), ended by
// signing out (Réglages → Quitter la démo).
//
// State, without any extra setting:
//  - university: the session token is DEMO_TOKEN. The timetable client (`edt.ts`) answers its calls from
//    ./data.ts; the student card (`studentCard.ts`) shows assets/demo/ images. Signing out clears the token.
//  - Izly: the saved Izly credentials are DEMO_IZLY. `izly/index.ts` answers from ./data.ts and
//    `izly/session.ts` refuses to send them anywhere. Unlinking Izly works as usual (deletes them);
//    "linking" again in demo mode saves them again instead of opening the Izly page.
// Nothing is sent to the university or Izly in demo mode. Buses, Crous, libraries, alerts and statistics
// are public / Beacon data and stay real.
import { Image } from 'react-native';
import type { Credentials } from '../credentials';
import { getToken } from '../session';

export const DEMO_TOKEN = 'beacon-demo';
export const DEMO_IZLY: Credentials = { username: 'beacon-demo', password: '000000' };

export const isDemoToken = (token: string | null | undefined) => token === DEMO_TOKEN;
export const isDemoIzly = (creds: Credentials | null | undefined) => creds?.username === DEMO_IZLY.username;

/** Whether the signed-in session is the demo (reads the token from the keychain). */
export async function isDemo(): Promise<boolean> {
  try {
    return isDemoToken(await getToken());
  } catch {
    return false;
  }
}

/** URI of a bundled image (a file in the app bundle in release builds, Metro in development). */
const assetUri = (module: number) => Image.resolveAssetSource(module)?.uri ?? '';

export const demoImages = {
  card: () => assetUri(require('../../../assets/demo/card.png')),
  barcode: () => assetUri(require('../../../assets/demo/barcode.png')),
  qr: () => assetUri(require('../../../assets/demo/qr.png')),
};
