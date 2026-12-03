# Beacon — project guide

Beacon is a student app for **Université d'Avignon**: personal timetable, free rooms, buses, Crous
restaurant attendance, digital student card and Izly payments. **Expo SDK 58 / React Native 0.88 /
Expo Router**, iOS and Android only (no web build). The project uses **npm** (`package-lock.json`), so use `npx`.

Private maintainer notes (how the university services were integrated, personal setup) live in a
gitignored `.claude/PRIVATE_CLAUDE.md` on the maintainer's machine. Don't recreate it or commit it.

## Expo has changed: don't trust your training data

Expo ships breaking changes every SDK release. Before writing code that touches an Expo, EAS or React Native
API, read the docs for SDK 58 (`https://docs.expo.dev/versions/v58.0.0/`), or start from
https://docs.expo.dev/llms.txt (index of all Expo docs, with corrections to common LLM misconceptions).
Never answer from memory.

- Add packages with `npx expo install <package>` (SDK-compatible versions), never `npm install`.
  `npx expo install --fix` and `npx expo-doctor` diagnose version / config issues.
- Navigation: **Expo Router**. Routes live in `src/app/` (every file there is a screen, `_layout.tsx` files
  define navigators); keep components, hooks and utils outside it. Import `Link`, `router` and
  `useLocalSearchParams` from `expo-router`.
- `ios/` and `android/` are generated (Continuous Native Generation, gitignored): never edit them by hand,
  configure native behaviour in `app.json` / `app.config.ts` and config plugins.
- Prefer Expo modules over third-party libraries, and check your available skills before adding a dependency.
- Releases are built by GitHub Actions (see CI below), not EAS Build; `eas.json` exists for development builds
  (`npx eas-cli@latest build --profile development`).

## Working rules

- **Git**: `main` = released code, `dev` = integration branch. Work on `dev` or on a feature branch
  off `dev`; pull requests target **`dev`**. Never commit to or merge into `main` unless the
  maintainer says so: **every push to `main` publishes a GitHub release** (see CI below).
- Run `npm run check` (type check + lint + Prettier check + unit tests, the same as CI) before declaring a
  task done; `npm run format` fixes formatting. Lint includes the React Compiler rules (no ref reads during
  render, no synchronous setState in effects), and warnings fail too.
- **Never commit credentials, tokens, session tickets, personal data or signing keys** (`.env*.local`,
  `*.jks`, `*.p12`… are gitignored). Test with your own account, keep tokens in memory only.
- **Don't hammer university servers** (`*.univ-avignon.fr`): no scripted probing or load. Ask the
  maintainer before adding a new endpoint.
- **Privacy promises are user-facing text** (onboarding): credentials are typed on the official pages,
  stored in the device keychain and only sent to the official services; location is never stored or
  sent; the only thing sent to the Beacon server is the daily anonymous statistics ping (opt-out in
  Réglages). Keep the text true if you change what the app sends, and keep the iOS privacy manifest
  (`ios.privacyManifests` in `app.json`), the App Store privacy labels and the hosted privacy policy in sync.
- iOS permission texts: French in the plugin options in `app.json`, translations in `locales/<lang>.json`
  (`ios` key, one file per iOS language). A new permission needs a text in every file.
- Don't start or kill the dev server unless asked: the maintainer usually has one running.
- **Never start `expo start` with `CI=1`**: it disables file watching and edits silently don't reload.

## CI / releases

`.github/workflows/android-release.yml` runs on every push to `main` (and manually): a `checks` job
(`checks.yml`) next to the build; the `release` job needs both, so failing checks → the APK is still built
(run artifact `apk`) but there's no release and no Discord post. Build: `npm ci` →
`expo prebuild -p android --clean` → `./gradlew assembleRelease` (arm64-v8a + armeabi-v7a) → signed with
the release keystore from repo secrets → GitHub release with `Beacon-<tag>.apk`.

- Tag = `v<expo.version in app.json>` (or `v<version>-build.<run>` if the tag already exists): **bump
  `expo.version` before merging a new version into `main`**.
- Changelog = commit subjects since the previous `v*` tag → write clear, imperative commit subjects
  (`feat: …`, `fix: …`, `ci: …`).
- Android `versionCode` = workflow run number (env `BEACON_VERSION_CODE`, read in `app.config.ts`).
- Beacon server URL: repo variable `BEACON_API_URL` → `EXPO_PUBLIC_BEACON_API_URL` at bundle time
  (unset → no statistics, and the onboarding says Beacon has no server).
- `.github/workflows/checks.yml` runs `npm run typecheck`, `lint`, `format:check` and `npm test` on every
  push to `dev` and on pull requests to `dev`; on `main` the release workflow calls it (`workflow_call`).
  Pushes to `dev` don't build anything.
- **Android auto-update** (`src/lib/appUpdate.ts`): once a day the app reads GitHub's latest release
  (`api.github.com/repos/GeoffreyGx/Beacon/releases/latest`), compares the `versionCode N` in the notes
  with its own, downloads the `.apk` asset, checks GitHub's SHA-256 digest and opens the Android installer
  (`REQUEST_INSTALL_PACKAGES` in `app.json`). Keep that notes line and the APK asset; don't mark
  releases as prerelease. Off in dev builds; switch + manual check in Réglages → Mises à jour.

## Features

| Tab / screen   | Route                      |                                                                                                                                                                                                          |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accueil        | `src/app/(tabs)/index.tsx` | Contextual "now bar" header (class in progress, next class, lunch, bus home…), alerts (server alerts + app update), student card button, editable widgets (Aujourd'hui, Resto U, Bus, Salles favorites). |
| Mon EDT        | `(tabs)/perso.tsx`         | Timetable of the selected favourite: one day with swipe on phones, week grid on wide screens.                                                                                                            |
| Salles         | `(tabs)/salles.tsx`        | Room availability grid (rooms × 30-min slots) with a draggable time cursor, search, campus filter, pinned rooms.                                                                                         |
| Payer          | `(tabs)/pay.tsx`           | Izly balance, QR payment, history. Tab hidden unless an Izly account is linked.                                                                                                                          |
| Carte étudiant | `src/app/card.tsx`         | Digital student card with barcode (cached offline).                                                                                                                                                      |
| Réglages       | `src/app/settings.tsx`     | Theme, language, bus stops, Izly, logout; "Développement" section in dev builds only.                                                                                                                    |

First launch shows the onboarding (`src/components/Onboarding.tsx`): university login → optional Izly
login → preferences.

**Demo mode** (`src/lib/demo/`, for App Review and curious users): "Essayer la démo" in the onboarding signs in
with `DEMO_TOKEN` and links the fictional Izly account `DEMO_IZLY`. The timetable client (`withDemo` in `edt.ts`),
`izly/index.ts` and `studentCard.ts` then answer from `demo/data.ts` (same data as the mock API, computed relative
to today) and `assets/demo/` images (`python3 assets/demo/generate.py`); nothing is sent to the university or
Izly (`izly/session.ts` refuses the demo account). Buses, Crous, libraries and the Beacon server stay real. A home
banner (`DemoBanner`) says so; Réglages → Quitter la démo signs out. A new university / Izly call → answer it in
demo mode too.

## Code map

```
src/app/                 routes only (Expo Router). _layout.tsx: I18nProvider > AppThemeProvider > SessionProvider > Stack
src/app/(tabs)/          tab screens; (tabs)/_layout.tsx gates on login + onboarding
src/components/          UI components (AgendaGrid, DayPager, RoomTimeline, NowBar, sheets, pickers, Buttons…)
src/components/izly/     Payer tab components
src/widgets/             home widgets + registry.ts
src/debug/DebugPanel.tsx dev-only now-bar scenarios (fake clock / events)
src/lib/                 logic: storage (keychain), store (createStore), prefs, session, edt*, events, time,
                         theme, i18n/, izly/, bus + gtfsRt (buses), crous, studentCard + mobileCard (card images from
                         backend-mobile), webview, http,
                         beaconApi + analytics + content (Beacon server, see below), appUpdate (Android)
tests/                   Jest setup, native mocks, helpers, fake EDT server: see tests/README.md
tests/mock-api/          Mockoon mock API (generated), see "Mock API" below
scripts/gen-icons.py     regenerates src/components/Icon.tsx
scripts/gen-mock-api.mjs generates tests/mock-api/ (Mockoon environment + OpenAPI)
assets/icon-src/         app icon generator (Pillow)
app.json / app.config.ts config; BEACON_PERSONAL_BUILD=1 → iOS bundle id with `.dev` suffix
```

## Beacon server

`GeoffreyGx/BeaconServer` (usually checked out at `../BeaconServer`) hosts what the university can't:
anonymous statistics and static content. The app finds it through `EXPO_PUBLIC_BEACON_API_URL`
(`.env.local`, see `.env.example`); unset → every server feature is off and nothing is sent.

- `src/lib/beaconApi.ts`: base URL + `beaconRequest()` (timeout).
- `src/lib/analytics.ts`: one ping a day (`POST /v1/analytics/ping`: random install ID, app
  version/build, platform, OS version); opt-out in Réglages → Confidentialité calls
  `DELETE /v1/analytics/installs/:id`. Changing the payload means changing `onboarding.privacyAnalytics`
  and `settings.analyticsHint` in every language.
- `src/lib/content.ts`: manifest + file cache (`/v1/content/manifest.json`), synced by `alerts.ts`.
  The onboarding privacy text says Beacon downloads announcements and sends nothing about the user:
  keep it true if content ever sends more than the request itself.
- `src/lib/alerts.ts`: every manifest file named `alert-*.json` is a home-screen alert
  (`style`: major / blockade / maintenance / normal / test, localized `title` / `content`, optional
  `startsAt` / `endsAt` / `dismissible` / `unverified` (grey "not from the university" note)), shown by `src/components/AlertStack.tsx` with the Android
  update banner. `test` alerts only show in dev builds (Réglages → Développement switch).
- `src/lib/legal.ts`: privacy policy (`GET /v1/legal/privacy`, Markdown), cached in `Paths.document/legal/`,
  shown by `src/app/privacy.tsx` (Réglages → À propos) with `src/components/Markdown.tsx` (subset parsed by
  `src/lib/markdown.ts`: no HTML, links only http(s) / mailto). Apple requires the policy to be reachable in the app.
- The server's `/v1` API is a contract with released apps: changes there must stay backward compatible.

## Conventions

- **i18n** (`src/lib/i18n/`): 18 languages (16 follow the OS; Ancient Greek and Latin are a user choice in Réglages). `fr.ts` is the reference
  (`as const`); every other file is `Record<TranslationKey, string>`, so a missing key fails `tsc`.
  **Add every new string to all language files**, with the same `{placeholders}` as French. Use
  `t('key', { param })` / `tn('key', n)`. Module-level strings must be lazy (functions), because the
  language can change at runtime. University/Izly/Crous data, stop names and the debug panel aren't
  translated. Dates go through the formatters in `src/lib/time.ts`.
- **Times**: API times are UTC; always convert to **Europe/Paris** with `src/lib/time.ts` (DST-safe,
  days as `YYYY-MM-DD` keys).
- **Storage**: only `src/lib/storage.ts` imports `expo-secure-store` (keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
  Keep values small; larger caches go to files in `Paths.document`. Preferences: `src/lib/prefs.ts`.
  `setItem` records every key in an index so the dev "Effacer toutes les données" button
  (`src/debug/wipe.ts`: keychain, files, cookies, server statistics, then reload → onboarding) finds them all.
- **Shared state outside React**: `createStore(initial)` from `src/lib/store.ts` (`useSyncExternalStore`).
- **Theme**: `makeStyles((c) => ({…}))` from `src/lib/theme.tsx` → `useStyles()`; colours come from the
  palette (light / OLED dark), never hard-coded per screen.
- **WebViews** (login, student card, Izly) must use `allowOnly(req, HOSTS)` in `onShouldStartLoadWithRequest`
  and `trustedMessage(e, [host])` for messages (`src/lib/webview.ts`).
- **Widgets**: add a component in `src/widgets/`, register it in `registry.ts` (`title()` /
  `description()` are functions returning `t(...)`).
- **Icons**: Remix Icon (license allows UI use, **forbids use as app icon/logo**). `Icon.tsx` is generated:
  edit `NAMES` in `scripts/gen-icons.py` and rerun it, don't edit `Icon.tsx` by hand. The app icon is
  original artwork from `assets/icon-src/generate.py`.
- **Debug code** stays behind `__DEV__` (Metro strips it from release bundles).
- Tabs: `import { Tabs } from 'expo-router/js-tabs'` (JS tabs, so SVG icons work everywhere).
- RN 0.88 typing: refs are `useRef<ComponentRef<typeof View>>`; `WebView` is typed as a function
  component, so use the `injectedJavaScript` prop rather than a ref.

## Mock API and unit tests

Details in **`tests/README.md`** (read it before writing tests or touching a university / Izly endpoint). The
rules that matter most:

- **Every request or WebView to the university / Izly hosts goes through `apiUrl()`** (`src/lib/mockApi.ts`), so
  dev builds can use the Mockoon mock (`npm run mock:api`). A new endpoint → add it to `scripts/gen-mock-api.mjs`
  and to the list in `src/lib/__tests__/mockApi.test.ts`; never edit the generated files in `tests/mock-api/`.
- Add tests for every change in `src/lib/` (and for components with behaviour), in `src/**/__tests__/`, never in
  `src/app/`. Never make real network requests: `mockFetch()` from `tests/helpers.ts`.
- Tests run in `America/Los_Angeles`: code that uses the device's time zone instead of Paris fails.

## Gotchas

- Expo Go doesn't work (native modules like `expo-file-system`, `expo-localization`, `expo-location`):
  use a development build. After adding a native module or changing a config plugin, run
  `npx expo prebuild --clean` and rebuild. If prebuild fails with ENOTEMPTY, delete `ios/` / `android/` first.
- **Android dev builds reload when you type "r" twice quickly in a WebView** (e.g. the Izly email field):
  React Native's double-R reload shortcut only ignores native text fields. Dev-only, not an app bug.
- Phone can't reach Metro (hotspot / IPv6-only network): `npx expo start --tunnel`.
- iOS stack headers are translucent: ScrollViews in stack screens need
  `contentInsetAdjustmentBehavior="automatic"`. Header height: `useHeaderHeight` from `expo-router/react-navigation`.
- iOS sticky ScrollView headers: RN replaces the sticky child's style, so wrap the header row in an extra `<View>`.
- `expo-location` adds "Always" permission strings by default; `app.json` disables them.
- Bus timetable cache (`src/lib/bus.ts`): bump `CACHE_VERSION` whenever the cached shape changes.
- Native Android builds need ~5–10 GB of free disk space.
- Server URL per build type: `.env.local` (development) is overridden in release bundles by
  `.env.production.local` (both gitignored; Expo reads `.env.production.local` first when `NODE_ENV=production`).
