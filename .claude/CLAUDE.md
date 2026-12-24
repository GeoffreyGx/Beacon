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
  configure native behaviour in `app.json` / `app.config.ts` and config plugins. Only exception: `ios/ci_scripts/`
  (Xcode Cloud scripts, committed; see CI below).
- Prefer Expo modules over third-party libraries, and check your available skills before adding a dependency.
- Releases are built by GitHub Actions (Android) and Xcode Cloud (iOS, see CI below), not EAS Build; `eas.json` exists for development builds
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
  sent; the Beacon server only gets the daily anonymous statistics ping (opt-out in Réglages) and, when
  the user turns on instant timetable notifications (consent dialog), the export link of the watched
  timetable, a push token, the language and the notification texts. Keep the text true if you change what the app sends, and keep the iOS privacy manifest
  (`ios.privacyManifests` in `app.json`), the App Store privacy labels and the hosted privacy policy in sync.
- iOS permission texts: French in the plugin options in `app.json`, translations in `locales/<lang>.json`
  (`ios` key, one file per iOS language). A new permission needs a text in every file.
- Don't start or kill the dev server unless asked: the maintainer usually has one running.
- **Never start `expo start` with `CI=1`**: it disables file watching and edits silently don't reload.

## CI / releases

`.github/workflows/android-release.yml` runs on every push to `main` (and manually): a `checks` job
(`checks.yml`) next to the build; the `release` job needs both, so failing checks → the APK is still built
(run artifact `apk`) but there's no release and no Discord post. Build: `npm ci` →
`expo prebuild -p android --clean` → `./gradlew assembleRelease` (arm64-v8a + armeabi-v7a) → `sign` job: signed with
the release keystore from repo secrets → `release` job: GitHub release with `Beacon-<tag>.apk`. Least privilege:
the workflow token is read-only and not kept by `checkout`; only `release` gets `contents: write`, and only `sign`
(no checkout, no dependencies) gets the keystore secrets. Keep it that way: `build` runs third-party code.

- Tag = `v<expo.version in app.json>` (or `v<version>-build.<run>` if the tag already exists): **bump
  `expo.version` before merging a new version into `main`**.
- Changelog = commit subjects since the previous `v*` tag → write clear, imperative commit subjects
  (`feat: …`, `fix: …`, `ci: …`).
- Android `versionCode` = workflow run number (env `BEACON_VERSION_CODE`, read in `app.config.ts`).
- Firebase (Android push): repo secret `GOOGLE_SERVICES_JSON` → `google-services.json` (gitignored) before prebuild;
  `app.config.ts` sets `android.googleServicesFile` only when that file exists (local builds without it skip FCM).
- Beacon server URL: repo variable `BEACON_API_URL` → `EXPO_PUBLIC_BEACON_API_URL` at bundle time
  (unset → no statistics, and the onboarding says Beacon has no server).
- **iOS / TestFlight (Xcode Cloud)**: the workflow (set up in App Store Connect, not in the repo) archives
  `ios/Beacon.xcworkspace` and ships to internal + external TestFlight whenever a tag `v*` appears, i.e. when the
  `release` job above has passed (`-build.N` re-release tags too). `ios/ci_scripts/ci_post_clone.sh` installs Node 24 and
  CocoaPods, writes `.env.production.local` from the workflow variable `EXPO_PUBLIC_BEACON_API_URL` (or
  `BEACON_API_URL`; the build fails without it), runs `npm ci`, `expo prebuild -p ios` and `pod install`.
  `ci_post_xcodebuild.sh` writes the TestFlight "What to Test" notes from the commit subjects since the previous
  `v*` tag. Build number = Xcode Cloud's `CI_BUILD_NUMBER` (read in `app.config.ts`); team = `ios.appleTeamId`.
  To skip a version on iOS, cancel its Xcode Cloud build.
- `.github/workflows/checks.yml` runs `npm run typecheck`, `lint`, `format:check` and `npm test` on every
  push to `dev` and on pull requests to `dev`; on `main` the release workflow calls it (`workflow_call`).
  Pushes to `dev` don't build anything.
- **Emulator APKs** (x86 / x86_64): `plugins/withAndroidAbis.js` writes `reactNativeArchitectures` into
  `android/gradle.properties` at prebuild (`BEACON_ANDROID_ABIS`, default every ABI; a `-PreactNativeArchitectures`
  Gradle flag still wins, which is how the release workflow stays ARM only). `.github/workflows/android-x86.yml`
  (manual) builds an x86 + x86_64 APK as the run artifact `apk-x86`, debug-signed, never released.
- **Android auto-update** (`src/lib/appUpdate.ts`): once a day the app reads GitHub's latest release
  (`api.github.com/repos/GeoffreyGx/Beacon/releases/latest`), compares the `versionCode N` in the notes
  with its own, downloads the `.apk` asset, checks GitHub's SHA-256 digest (a release without one is ignored) and opens the Android installer
  (`REQUEST_INSTALL_PACKAGES` in `app.json`). Keep that notes line and the APK asset; don't mark
  releases as prerelease. Off in dev builds; switch + manual check in Réglages → Mises à jour.

## Features

| Tab / screen   | Route                      |                                                                                                                                                                                                                                                                                                                                                  |
| -------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Accueil        | `src/app/(tabs)/index.tsx` | Contextual "now bar" header (class in progress, next class, lunch, bus home…), alerts (server alerts, unread timetable changes, app update), student card button, editable widgets (Aujourd'hui, Resto U, Bus, Salles favorites, Évaluations à venir).                                                                                           |
| Mon EDT        | `(tabs)/perso.tsx`         | Timetable of the selected favourite: one weekday with swipe on phones in portrait, Mon–Fri grid on wide screens and in landscape (weekends skipped); history button → `changes.tsx`.                                                                                                                                                             |
| Salles         | `(tabs)/salles.tsx`        | Room availability grid (rooms × 30-min slots) with a draggable time cursor, search, campus filter, pinned rooms.                                                                                                                                                                                                                                 |
| Payer          | `(tabs)/pay.tsx`           | Izly balance, QR payment, history. Tab hidden unless an Izly account is linked.                                                                                                                                                                                                                                                                  |
| Carte étudiant | `src/app/card.tsx`         | Digital student card with barcode (cached offline).                                                                                                                                                                                                                                                                                              |
| Itinéraire     | `src/app/itinerary.tsx`    | Journeys to the university (home stop, GPS position or any stop → Centre-ville / Agroparc / any stop): walking, waits, transfers between ORIZO buses and ZOU! coaches; tap a journey for the step-by-step sheet. Opened from the Bus widget's itinerary button (from its stop), its journey sheet ("Autres trajets") and the now bar's bus card. |
| Réglages       | `src/app/settings.tsx`     | Theme, language, bus stops, timetable notifications, Izly, logout; "Développement" section in dev builds only.                                                                                                                                                                                                                                   |

First launch shows the onboarding (`src/components/Onboarding.tsx`): university login → optional Izly
login → preferences (theme, language, bus stops, timetable change notifications, location). The timetable
(`PersonalDataProvider`) already loads during these steps, so the notification choice there works like in Réglages.

**Demo mode** (`src/lib/demo/`, for App Review and curious users): "Essayer la démo" in the onboarding signs in
with `DEMO_TOKEN` and links the fictional Izly account `DEMO_IZLY`. The timetable client (`withDemo` in `edt.ts`),
`izly/index.ts` and `studentCard.ts` then answer from `demo/data.ts` (same data as the mock API, computed relative
to today) and `assets/demo/` images (`python3 assets/demo/generate.py`); nothing is sent to the university or
Izly (`izly/session.ts` refuses the demo account). Buses, Crous, libraries and the Beacon server stay real. A home
banner (`DemoBanner`) says so; Réglages → Quitter la démo signs out. A new university / Izly call → answer it in
demo mode too.

**Offline copy** (`src/lib/offlineCache.ts`, for spotty campus networks): the favoris, the last 3 timetables shown
(`Paths.document/offline-timetable.json`), the room list (`offline-room-list.json`) and the pinned rooms' events from
today on (`offline-rooms.json`; never the other rooms) are saved by every successful download and deleted at logout.
Saved copies are shown at once and replaced by the download, so Mon EDT, the now bar, the timetable widgets, the
favourite rooms widget and the pinned rooms of Salles work without network (`useRoomEvents(…, { offlineCodes })`: the
pinned codes). A failed download (not a session error) keeps the copy shown (`sync: 'offline'`, `useRoomEvents().offline`)
and is retried by `useRetryWhileOffline` (`src/lib/connectivity.ts`: `expo-network` reconnect, back to the foreground,
every 30 s in the foreground). Refreshing keeps what is shown (`refreshing` → spinner in the `DateBar` button). Offline
indicators: `OfflineNotice` (home card with a retry; an icon in Mon EDT's status bar), an icon in the rooms widget header
and in the Salles status bar. Bump `VERSION` in `offlineCache.ts` when a saved shape changes.

**Now bar and location context**: the now bar's rules are pure functions in `src/lib/nowPlan.ts` (`dayContext` →
`planNow` → `resolveBus`; `NowBar.tsx` only draws the plan, tests in `nowPlan.test.ts`). The bus card shows the
destination only, plus the walk to the stop when it is the nearest one found from the position. The location context is
called **Dynamic Location Context** in the app (a name, never translated: `LOCATION_CONTEXT_NAME`, a `{name}`
placeholder in the strings). It is opt-in (pref `now_location`, off by default; `LocationContextSettings` in the
onboarding's Localisation card and in Réglages → Localisation, with the bus stops; turning it on asks for the foreground
permission). `src/lib/placeContext.ts` reads the position when Accueil
shows and every minute while it stays shown in the foreground (`usePlace`; `approximatePosition` in `location.ts`: a fix
from the last minute, else Balanced accuracy; no background location) and keeps only a `Place` in memory: on campus
Centre-ville / Agroparc (fixed building coordinates, enter at 300 m, leave at 450 m), off campus, near the home stop or not
(500 m / 600 m). Never stored or sent: keep the onboarding text and the iOS permission texts true. Fixes less precise than
500 m are ignored; a place older than 3 min isn't used. `locatedPlan` then wins over the timetable: not on the class's
campus → the class and the bus to it (`toClass`); on (or within 1 km of) the next class's campus → its room, no bus
(the campus library after a gap ≥ 1 h); on the other campus → the bus between campuses; off campus → the bus from the home
stop within 500 m of it, else from the nearest stop with a direct line to that campus (`nearestStopServing` in `bus.ts`,
≤ 1.2 km walk); at meal time only the next class's campus gets its own restaurant, everywhere else both (under the bus or alone); after the last class off campus → no bus
home. A tag next to the date says where you are when the place changed the view. Debug panel → "Position" fakes it.

## Timetable changes (history, alert, notifications)

One **watched** timetable (Réglages → Notifications, pref `edt_watch`; unset = the one shown in Mon EDT) is compared
over the next 4 weeks; what changes goes to a history shown by `src/app/changes.tsx` (home alert "your timetable has
changed", Mon EDT's history button, notification taps).

- `src/lib/ics.ts`: parser of the ICS export `edt-api/api/exportAgenda/tdoption/<hashUrl>` (no token; `hashUrl` comes
  with every `events_perso` / `events_favori` response, a new one each time, the old ones keep working). Its
  `DESCRIPTION` is the JSON `title`; cancelled classes are absent, holidays are all-day `Férié` events, validity in
  `X-CALSTART` / `X-CALEND`. `toIcs` writes one (demo mode, tests).
- `src/lib/edtDiff.ts`: `normalizeForWatch` (drops cancelled classes, travel slots, holidays, weekend classes) makes the JSON and the
  ICS of one timetable identical, so a cancellation shows as "cancelled or removed". `diffEvents` (added / removed /
  moved, `WATCH_DAYS` = 28, classes not started yet) + the texts.
- `src/lib/edtWatch.ts`: the "notified" snapshot (`Paths.document/edt-snapshot.json`, normalized window, written by
  every fetch so a change is reported once; bump `VERSION` when its shape changes), the export link (keychain
  `edt_watch_link`, readable after first unlock; replaced only when it's for another timetable, refused, past
  `X-CALEND` or 30 days old), the watched-timetable choice.
- `src/lib/edtChanges.ts`: foreground loads of the watched timetable (`personalData.tsx`, which also fetches it when
  it isn't the one shown) → diff with the snapshot → `src/lib/edtHistory.ts` (`Paths.document/edt-changes.json`, 50
  entries / 90 days, unread = newer than the last opening of the screen).
- `src/lib/edtBackground.ts`: notification mode `edt_notify_mode` (`off` | `periodic` | `instant`). Periodic =
  `expo-background-task` task `beacon-edt-check`, every ≥ 120 min (the OS decides; iOS rarely, never after a
  force-quit), one request to the ICS export (no token, no CAS login, works on a locked iPhone), diff, history,
  local notification listing the changes (`notificationBody` in `edtDiff.ts`: one line per change with an emoji
  ➕ / ❌ / 🔁 and the day, at most 5) (`expo-notifications`, Android channel `timetable`, icon
  `assets/notification-icon.png` from the icon generator) opening `/changes`. Nothing sent to the Beacon server.
  Dev tools in Réglages → Développement (simulate a change, run the check, trigger the OS task).
- `src/lib/edtPush.ts`: instant mode = a subscription to the `notify` module of BeaconServer (`/v1/notify/subscriptions`:
  POST, PUT with the changed fields or `{}` once a day as heartbeat, DELETE; `{id, secret}` in the keychain, deletions
  retried until confirmed; a saved subscription is reused, e.g. after an iOS reinstall). Sends the export link, the
  native push token (`getDevicePushTokenAsync`: APNs hex / FCM), `apnsEnv` (`sandbox` in dev builds, `production`
  otherwise) + bundle ID, the language, the 4 notification texts already translated, the line templates of
  detailed pushes (`details`: the `edtChanges.*` texts with an emoji and `{day}`, `edtNotif.more`, the Intl locale,
  Latin / Ancient Greek day and month names) and the app version. Kept in
  step on launch, back to the foreground, new push token and new link (`setLinkListener` in `edtChanges.ts`);
  `status: 'refresh'` marks the link broken so the next foreground load replaces it. The server polls the export and
  sends a push listing the changed classes, built like `notificationBody` from those templates (the server keeps
  each class's subject, room and group encrypted for that; generic text if it lacks anything) (`type` `edt-change` /
  `edt-refresh` at the APNs payload root / in FCM `data`): a tap
  opens `/changes`, and an `edt-change` push (tapped or received in the foreground) runs
  `checkTimetable({ notify: false })` so the history has the details. Not offered in demo mode, without a server, or when the server's `GET /v1/notify` doesn't list the platform
  (`NOTIFY_ENABLED=0`, missing push keys, server older than 1.2.1): `usePushAvailable` asks once per launch.
  Needs `enableRemoteNotifications` (expo-notifications plugin, `aps-environment` entitlement) and, on Android,
  `google-services.json` (see CI). Dev builds show the push token in Réglages → Développement (tap to copy) for
  Apple's Push Notifications Console. Changing what is sent means changing `settings.edtInstantConsent`,
  `settings.edtNotifyHint.instant` and `onboarding.privacyPush` in every language, the privacy manifest and policy.

## Code map

```
src/app/                 routes only (Expo Router). _layout.tsx: I18nProvider > AppThemeProvider > SessionProvider > Stack
src/app/(tabs)/          tab screens; (tabs)/_layout.tsx gates on login + onboarding
src/components/          UI components (AgendaGrid, DayPager, RoomTimeline, NowBar, sheets, pickers, Buttons…)
src/components/izly/     Payer tab components
src/widgets/             home widgets + registry.ts
src/debug/DebugPanel.tsx dev-only now-bar scenarios (fake clock / events)
src/lib/                 logic: storage (keychain), store (createStore), prefs, session, edt*, events, time,
                         theme, i18n/, izly/, bus + gtfsRt (buses), zou (ZOU! coaches), journey (trip planner), location,
                         crous, studentCard + mobileCard (card images from backend-mobile), webview, http,
                         beaconApi + analytics + content (Beacon server, see below), appUpdate (Android)
tests/                   Jest setup, native mocks, helpers, fake EDT server: see tests/README.md
tests/mock-api/          Mockoon mock API (generated), see "Mock API" below
scripts/gen-icons.py     regenerates src/components/Icon.tsx
scripts/gen-mock-api.mjs generates tests/mock-api/ (Mockoon environment + OpenAPI)
scripts/prebuild.mjs     expo prebuild that keeps ios/ci_scripts/ (npm run native:prebuild)
assets/icon-src/         app icon generator (Pillow)
app.json / app.config.ts config; BEACON_PERSONAL_BUILD=1 → iOS bundle id with `.dev` suffix
```

## Beacon server

`GeoffreyGx/BeaconServer` (usually checked out at `../BeaconServer`) hosts what the university can't:
anonymous statistics, static content and timetable change pushes (`edtPush.ts` above). The app finds it through `EXPO_PUBLIC_BEACON_API_URL`
(`.env.local`, see `.env.example`); unset → every server feature is off and nothing is sent.

- `src/lib/beaconApi.ts`: base URL + `beaconRequest()` (timeout).
- `src/lib/analytics.ts`: one ping a day (`POST /v1/analytics/ping`: random install ID, app
  version/build, platform, OS version); opt-out in Réglages → Confidentialité calls
  `DELETE /v1/analytics/installs/:id`. Kept within the CNIL's audience measurement exempt from consent:
  nothing before the onboarding is finished, the ID is replaced every 13 months, and the server deletes
  installs unused for 400 days or 25 months old; no other use, no third party. Breaking one of these means
  asking for consent instead. Changing the payload means changing `onboarding.privacyAnalytics`
  and `settings.analyticsHint` in every language.
- `src/lib/content.ts`: manifest + file cache (`/v1/content/manifest.json`), synced by `alerts.ts`. Files are only
  downloaded from the server (a `url` on another origin → `/v1/content/files/<name>`, so keep that route) and kept
  only when their size and SHA-256 match the manifest.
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
- **Weekends**: the university is closed, so Saturday / Sunday classes are planning software mistakes: `personalData`
  drops them (`isWeekendEvent`), Mon EDT skips weekends, and they are never notified (app and BeaconServer's `onWeekend`).
- **Times**: API times are UTC; always convert to **Europe/Paris** with `src/lib/time.ts` (DST-safe,
  days as `YYYY-MM-DD` keys).
- **Storage**: only `src/lib/storage.ts` imports `expo-secure-store` (keychain, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`).
  Keep values small; larger caches go to files in `Paths.document`. Preferences: `src/lib/prefs.ts`.
  `setItem` records every key in an index so the dev "Effacer toutes les données" button
  (`src/debug/wipe.ts`: keychain, files, cookies, server statistics, then reload → onboarding) finds them all.
- **Random secrets and IDs** (nonces, install IDs): `randomHex()` from `src/lib/random.ts` (`expo-crypto`). Hermes has no
  `crypto.getRandomValues` and `Math.random` is predictable: never use them for anything secret.
- **Shared state outside React**: `createStore(initial)` from `src/lib/store.ts` (`useSyncExternalStore`).
- **Polling** (live data: Crous, libraries, bus realtime): `createPoller(fetcher, ms)` from `src/lib/poller.ts`, one
  request per key for every component watching it, paused in the background. Keep intervals ≥ 30 s: every request
  keeps the radio awake (heat and battery, low-end Android phones). Clocks: `useNow(ms, active)` with the screen's
  focus, never a bare `setInterval`.
- **Theme**: `makeStyles((c) => ({…}))` from `src/lib/theme.tsx` → `useStyles()`; colours come from the
  palette (light / OLED dark), never hard-coded per screen.
- **WebViews** (login, student card, Izly) must set `originWhitelist={ORIGIN_WHITELIST}` and use `allowOnly(req, HOSTS)` in `onShouldStartLoadWithRequest`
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

## Buses, ZOU! and journeys

- `src/lib/bus.ts`: ORIZO GTFS (`parseFeed` is generic: network, id prefix, trip filter), departures, line colours
  (`lineColor(tt, departure)`, keyed by `lineKey(network, line)`); `gtfsRt.ts` decodes ORIZO TripUpdates. Trips keep
  the stops where riders can't get on / off (`noPickup` / `noDropOff`, GTFS `pickup_type` / `drop_off_type` 1;
  `canBoard` / `canAlight`): ZOU! coaches leaving Avignon only take riders on in town, coaches arriving only let them
  off, so a coach never carries anyone within Avignon. Departures and journeys respect them.
- `src/lib/zou.ts`: Région Sud ZOU! coaches (Proximité + Express GTFS from datasud.fr, ~3.6 MB each). Downloaded only
  when a screen asks (`useTimetable(active, rt, { zou: true })`: itinerary, stop pickers, Bus widget), filtered on the
  device (`keepZouTrips`) to coach trips calling in Avignon (INSEE 84007, read from the stop_id suffix) and the feeder
  trips meeting them at a stop less than 40 km from Avignon (913 Carpentras → Cavaillon, then 907), cached 14 days.
  Stop ids are prefixed (`zou-prox:` / `zou-exp:`); names get their commune (`zouCommunes.ts`: a commune missing there
  shows as its INSEE code, add it), and a ZOU! stop within 400 m of an ORIZO stop with the same name takes its name, so
  both networks meet at one stop (one further away gets its commune, so it stays another stop). `loadZouTimetable`
  returns an old copy at once and renews it in the background; `useLoadedZou` gives it to every screen; a failed download
  waits 10 min unless the user opens a screen that needs it (`retryZou`). Stops with coaches only (`coachStops`) count as
  300 m further when looking for the nearest stop. No ZOU! real time, no TER trains.
- `src/lib/journey.ts`: `planJourneys` = round-based Connection Scan (≤ 4 rides, ≤ 500 m transfer walks, ≤ 1.2 km
  access walks and walks from the last stop to a destination stop, 2 min minimum change, 3 min after a ZOU! coach (no
  real time), 8 h horizon), ORIZO real time applied (delays, skipped stops, cancelled trips). Like a maps app: a
  transfer costs 5 min (one more vehicle must save more), walking is kept as short as possible (a bus to the campus
  beats a walk from the coach station when it's no slower, a vehicle is boarded at the stop of its route needing the
  least walking, a long walk-only option stays only when it's the fastest), departure = when the vehicle leaves, as late
  as the connection allows (`leaveLater`). It runs while rendering, so keep it fast: rounds only board where the previous
  one improved, and scanning stops once the journeys shown are final (`settled`). Feeds are read in slices of a few ms
  (`readFeed`), never in one go on the JS thread. A realtime update is about one day's run (`updateIsFor` in `bus.ts`).
  Checked against Google Maps (bus mode) from Châteaurenard, Carpentras, Cavaillon, Orange and Apt: the tests in
  `journey.test.ts` ("like a maps app") replay those cases. Known differences: Google has TER trains, and its ZOU! data
  (not the datasud feed) lets riders off some coaches leaving Avignon (707 → 907 → Lycée Agricole). `journeySteps` turns a journey into the summary steps
  (walk, wait, ride, alight, arrive) shown by `src/components/Journey.tsx`, `journeyChain` the card's chain.
- Bus widget (`src/widgets/BusWidget.tsx`): its campus targets are unchanged (Centre-ville, and Agroparc via
  `campusChangeStop` from Centre-ville, minus the campus the stop is at); each gets the next journey from the
  selected stop pinned first (`pinnedTo`, planned once a minute) as a `JourneyRow`, the size of a departure (the widget
  is a timetable, not a planner), else the next direct bus. Departures of every line fill the rows left (4 in all). Its
  toolbar (`StopControls.tsx`, shared look: stop button + square tool buttons) has an itinerary button. The widget
  downloads the ZOU! timetable.

## Orientation

`app.json` `orientation: "default"`, but only **Mon EDT and Salles** turn to landscape: the root stack in
`src/app/_layout.tsx` sets each screen's native `orientation` option from `src/lib/orientation.ts` (`portrait` everywhere,
`default` on the `(tabs)` screen while one of `LANDSCAPE_TABS` is shown). `default` follows the system auto-rotate setting on
Android and the Control Center lock on iOS (iPads without `requireFullScreen` rotate anyway). Layouts read
`useWindowDimensions()`, never sensors.

- In landscape (window wider than tall, `useSideLayout`) the two grids put their controls in a `SideRail` on the left
  so the grid keeps the window's height: on top the selector as a whole `OptionList` (timetables / campuses, scrolls
  when long; Salles' search above it), at the bottom (`bottom`, `footer`) the `DateBar vertical` and the status line.
  Mon EDT's week view (landscape, wide screens) is a `DayPager` moving by 7 days, labelled "Week N" (ISO, `isoWeek`). Backgrounds run under the
  side safe-area insets (no black bars): the rail covers the left one, and `AgendaGrid` / `RoomTimeline` take
  `insetRight` (header and lines to the edge, content before it). Those side insets come from `useSideInsets`
  (`src/lib/notch.ts`): iOS reports the notch's inset on both sides in landscape, so only the notch's side (from
  `expo-screen-orientation`'s interface orientation) keeps it, the other gets `CORNER_INSET` (rounded corners); Android insets are used as they are.
- `Sheet` declares `supportedOrientations` from `useLandscapeAllowed()` (iOS modals are portrait-only otherwise, and a
  landscape modal could turn a portrait screen). It caps its height to the window, so sheet contents must scroll
  (`flexShrink: 1` on their ScrollView). Other modals stay portrait.

## Gotchas

- Expo Go runs the base app, but not what needs Beacon's own native config (remote push notifications,
  config plugins, permission texts…): test those in a development build. After adding a native module or changing a config plugin, run
  `npm run native:prebuild` and rebuild. If prebuild fails with ENOTEMPTY, delete `ios/` / `android/` first.
- **Android dev builds reload when you type "r" twice quickly in a WebView** (e.g. the Izly email field):
  React Native's double-R reload shortcut only ignores native text fields. Dev-only, not an app bug.
- Phone can't reach Metro (hotspot / IPv6-only network): `npx expo start --tunnel`.
- iOS stack headers are translucent: ScrollViews in stack screens need
  `contentInsetAdjustmentBehavior="automatic"`. Header height: `useHeaderHeight` from `expo-router/react-navigation`.
- iOS sticky ScrollView headers: RN replaces the sticky child's style, so wrap the header row in an extra `<View>`.
- `expo-location` adds "Always" permission strings by default; `app.json` disables them.
- Bus timetable cache (`src/lib/bus.ts`): bump `CACHE_VERSION` whenever the cached shape changes. Same for the ZOU!
  cache (`src/lib/zou.ts`, `zou-timetable.json`).
- Background tasks don't run in the iOS simulator (no BGTaskScheduler): test the timetable check on a
  device. `triggerTaskWorkerForTestingAsync` only works in dev builds.
- Native Android builds need ~5–10 GB of free disk space.
- Native Android builds on Windows: the `ninja` bundled with CMake 3.22.1 can't create the long object paths of
  Reanimated (`ninja: error: mkdir(...)`). Point `cmake.dir` in `android/local.properties` to a CMake ≥ 3.31 from
  the SDK (its ninja handles long paths), delete `node_modules/*/android/.cxx`, and rebuild.
- `npx expo prebuild` deletes `ios/` before generating it, **even without `--clean`** (the default; `--no-clean` turns it
  off), so also the committed `ios/ci_scripts/`. Use `npm run native:prebuild -- -p ios` (`scripts/prebuild.mjs`), which
  keeps them; after a plain prebuild, restore them with `git checkout -- ios/ci_scripts`. `-p android` leaves `ios/` alone.
- Server URL per build type: `.env.local` (development) is overridden in release bundles by
  `.env.production.local` (both gitignored; Expo reads `.env.production.local` first when `NODE_ENV=production`).
