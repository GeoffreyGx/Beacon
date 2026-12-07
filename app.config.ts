// Extends app.json. Set BEACON_PERSONAL_BUILD=1 to build with a free Apple
// "Personal Team": the real bundle ID belongs to the distribution team, and
// a bundle ID can only be registered to one team, so personal builds use a
// separate ".dev" ID (installable side by side with the TestFlight app).
// BEACON_VERSION_CODE (CI) sets the Android versionCode, CI_BUILD_NUMBER (Xcode Cloud) the iOS build number.
// google-services.json (Firebase, for Android push notifications) is used when it exists: gitignored, written
// by the Android release workflow from the GOOGLE_SERVICES_JSON secret; builds without it work, without FCM.
import type { ConfigContext, ExpoConfig } from 'expo/config';

// The app's tsconfig has no Node types: type the one fs function used here (this file runs in Node).
const { existsSync } = require('fs') as { existsSync: (path: string) => boolean };

const GOOGLE_SERVICES = './google-services.json';

export default ({ config }: ConfigContext): ExpoConfig => {
  const personal = process.env.BEACON_PERSONAL_BUILD === '1';
  return {
    ...config,
    name: config.name ?? 'Beacon',
    slug: config.slug ?? 'Beacon',
    ios: {
      ...config.ios,
      // Personal builds: the free team is picked in Xcode, not the distribution team of app.json.
      ...(personal && {
        bundleIdentifier: `${config.ios?.bundleIdentifier ?? 'com.geoffreygx.beacon-au'}.dev`,
        appleTeamId: undefined,
      }),
      // Set by Xcode Cloud (its build number) so each TestFlight upload has a new one.
      ...(process.env.CI_BUILD_NUMBER && { buildNumber: process.env.CI_BUILD_NUMBER }),
    },
    android: {
      ...config.android,
      // Set by the GitHub release workflow (run number) so each APK can update the previous one.
      ...(process.env.BEACON_VERSION_CODE && { versionCode: Number(process.env.BEACON_VERSION_CODE) }),
      ...(existsSync(GOOGLE_SERVICES) && { googleServicesFile: GOOGLE_SERVICES }),
    },
  };
};
