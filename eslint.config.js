// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
// Turns off the ESLint rules that conflict with Prettier (formatting is checked by `npm run format:check`).
const prettierConfig = require('eslint-config-prettier/flat');

module.exports = defineConfig([
  expoConfig,
  prettierConfig,
  {
    // Tests load modules with require() inside jest.mock() factories and jest.isolateModules().
    files: ['**/__tests__/**', 'tests/**'],
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    ignores: ['dist/*', 'coverage/*'],
  },
]);
