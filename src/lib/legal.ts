// Privacy policy, served as Markdown by the Beacon server (`beaconApi.ts`) and shown by the
// `privacy` screen (Réglages → À propos). Apple requires it to be reachable from inside the app.
//
//   GET /v1/legal/privacy → text/markdown
//
// The last copy is kept in Paths.document/legal/privacy.md so the policy still opens offline. The
// request sends nothing about the user (same promise as the announcements in `content.ts`).
// Server unreachable, erroring or answering something that isn't the document (captive portal HTML,
// empty or huge body): the cached copy stays and `error` is set.
import { useEffect } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { beaconApiAvailable, beaconRequest } from './beaconApi';
import { createStore } from './store';

export const PRIVACY_PATH = '/v1/legal/privacy';
/** Far more than a policy needs: anything bigger isn't the document. */
const MAX_BYTES = 256 * 1024;

/** Whether this build can show the policy (it has a Beacon server). */
export const privacyPolicyAvailable = beaconApiAvailable;

type State = {
  /** Markdown of the policy: undefined until the cache is read, null if there is none yet. */
  text: string | null | undefined;
  loading: boolean;
  /** The last refresh failed (the cached text, if any, is still shown). */
  error: boolean;
};
const store = createStore<State>({ text: undefined, loading: false, error: false });

const dir = () => new Directory(Paths.document, 'legal');
const cacheFile = () => new File(dir(), 'privacy.md');

async function readCache(): Promise<string | null> {
  try {
    const f = cacheFile();
    return f.exists ? await f.text() : null;
  } catch {
    return null;
  }
}

let loaded: Promise<void> | null = null;
/** Reads the cached copy into the store (once). */
export function loadPrivacyPolicy(): Promise<void> {
  return (loaded ??= readCache().then((text) => {
    if (store.get().text === undefined) store.set({ text });
  }));
}

/** Whether a response body looks like the Markdown document and not an error / login page. */
export function isPolicyText(body: string): boolean {
  const s = body.trim();
  return s.length > 0 && !/^<(!doctype|html|\?xml)/i.test(s);
}

let refreshing: Promise<void> | null = null;
/** Downloads the current policy and caches it. Never throws: failures set `error`. */
export function refreshPrivacyPolicy(): Promise<void> {
  if (!privacyPolicyAvailable) return Promise.resolve();
  return (refreshing ??= (async () => {
    await loadPrivacyPolicy();
    store.set({ loading: true, error: false });
    try {
      const text = await beaconRequest(
        PRIVACY_PATH,
        { headers: { Accept: 'text/markdown, text/plain;q=0.9' } },
        {
          timeoutMs: 15_000,
          read: async (res) => {
            if (!res.ok) throw new Error(`privacy policy: HTTP ${res.status}`);
            const type = res.headers.get('content-type') ?? '';
            if (/html|json/i.test(type)) throw new Error(`privacy policy: unexpected ${type}`);
            return res.text();
          },
        },
      );
      if (text.length > MAX_BYTES || !isPolicyText(text)) throw new Error('privacy policy: not a document');
      store.set({ text, loading: false, error: false });
      try {
        const folder = dir();
        if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
        // Write next to it, then rename: a reader never sees a half-written file.
        const part = new File(folder, '.privacy.md.part');
        await part.write(text);
        await part.move(cacheFile(), { overwrite: true });
      } catch {
        // Not cached: shown anyway, downloaded again next time.
      }
    } catch {
      store.set({ loading: false, error: true });
    } finally {
      refreshing = null;
    }
  })());
}

/** The policy for the screen: shows the cached copy at once and refreshes it in the background. */
export function usePrivacyPolicy(): State {
  useEffect(() => {
    refreshPrivacyPolicy();
  }, []);
  return store.useValue();
}
