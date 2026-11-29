// jest-expo's test environment, plus Node's own fetch as `__nodeFetch`: the preset's setup loads `expo`,
// which replaces the global fetch with Expo's (a native stub under Jest), so the tests can't reach Node's
// otherwise. Only the opt-in mock API test uses it (src/lib/__tests__/mockApi.live.test.ts).
const ExpoEnvironment = require('jest-expo/src/preset/nativeEnvironment');

module.exports = class BeaconEnvironment extends ExpoEnvironment {
  constructor(config, context) {
    super(config, context);
    this.global.__nodeFetch = fetch;
  }
};
