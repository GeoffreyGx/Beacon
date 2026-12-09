// Unit tests: `npm test` (also run by CI), `npm run test:watch` while working, `npm run test:coverage`.
// Test files: `src/**/__tests__/*.test.ts(x)`, never inside src/app/ (every file there is a route).
// jest-expo mocks the native side of Expo modules; the modules the app's own code relies on get
// in-memory versions from tests/mocks/ (keychain, files, expo/fetch → global fetch).
/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  globalSetup: '<rootDir>/tests/globalSetup.js',
  testEnvironment: '<rootDir>/tests/environment.js',
  // Mock calls are reset and spies restored between tests.
  clearMocks: true,
  restoreMocks: true,
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  testMatch: ['<rootDir>/src/**/__tests__/**/*.test.ts?(x)'],
  moduleNameMapper: {
    '^expo-secure-store$': '<rootDir>/tests/mocks/expo-secure-store.ts',
    '^expo-file-system$': '<rootDir>/tests/mocks/expo-file-system.ts',
    '^expo/fetch$': '<rootDir>/tests/mocks/expo-fetch.ts',
    '^expo-notifications$': '<rootDir>/tests/mocks/expo-notifications.ts',
    '^expo-network$': '<rootDir>/tests/mocks/expo-network.ts',
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|standard-navigation)',
  ],
  collectCoverageFrom: ['src/**/*.{ts,tsx}', '!src/**/__tests__/**', '!src/app/api/**', '!src/components/Icon.tsx'],
};
