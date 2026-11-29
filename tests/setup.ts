// Runs before each test file (see jest.config.js).
// Safe-area insets without a native <SafeAreaProvider> (the library's own Jest mock).
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);
import { __store } from 'expo-secure-store';
import { __dirs, __files } from 'expo-file-system';

beforeEach(() => {
  (__store as Map<string, string>).clear();
  (__files as Map<string, Uint8Array>).clear();
  (__dirs as Set<string>).clear();
});

afterEach(() => {
  jest.useRealTimers();
});
