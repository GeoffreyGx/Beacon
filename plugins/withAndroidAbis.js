// Config plugin: sets the CPU architectures (ABIs) the native Android code is built
// for, so APKs also run on x86 / x86_64 emulators (Android Studio AVDs, BlueStacks, Waydroid…).
// `reactNativeArchitectures` in android/gradle.properties = BEACON_ANDROID_ABIS at prebuild time, or every ABI
// (arm64-v8a, armeabi-v7a, x86, x86_64). A Gradle flag still wins for one build:
// `./gradlew assembleRelease -PreactNativeArchitectures=x86,x86_64` (emulator-only APK, smaller and faster to build).
// The release workflow passes `-PreactNativeArchitectures=arm64-v8a,armeabi-v7a`, so production APKs stay ARM only.
const { withGradleProperties } = require('expo/config-plugins');

const ALL_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

/** "x86, x86_64" → "x86,x86_64"; throws on an unknown ABI so a typo doesn't build an APK that runs nowhere. */
function parseAbis(value) {
  const abis = value
    .split(',')
    .map((abi) => abi.trim())
    .filter(Boolean);
  const unknown = abis.filter((abi) => !ALL_ABIS.includes(abi));
  if (!abis.length || unknown.length) {
    throw new Error(`withAndroidAbis: unknown ABI(s) "${unknown.join(',') || value}", expected some of ${ALL_ABIS.join(',')}`);
  }
  return abis.join(',');
}

function withAndroidAbis(config, { abis } = {}) {
  const value = parseAbis(process.env.BEACON_ANDROID_ABIS || abis || ALL_ABIS.join(','));
  return withGradleProperties(config, (cfg) => {
    const KEY = 'reactNativeArchitectures';
    cfg.modResults = cfg.modResults.filter((item) => !(item.type === 'property' && item.key === KEY));
    cfg.modResults.push({ type: 'property', key: KEY, value });
    return cfg;
  });
}

module.exports = withAndroidAbis;
module.exports.parseAbis = parseAbis;
