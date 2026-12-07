import lint from '@caffelatte23/oxc-config/lint';
import { defineConfig } from 'oxlint';
import {
  REACT_NATIVE_RULES,
  RECOMMENDED_RULES,
} from 'oxlint-plugin-react-doctor';

export default defineConfig({
  extends: [lint],
  plugins: ['eslint', 'import', 'typescript', 'react', 'jsx-a11y', 'vitest'],
  jsPlugins: [
    { name: 'react-doctor', specifier: 'oxlint-plugin-react-doctor' },
  ],
  ignorePatterns: ['**/styled-system/**', '**/dist/**'],
  rules: {
    ...RECOMMENDED_RULES,
    'no-restricted-imports': [
      'error',
      {
        patterns: [
          {
            group: ['@ui-sdk/react/*'],
            message:
              'apps/desktop/src/ui/ から import し、AlertDialog.Content の形で使う',
          },
          {
            group: ['expo-audio', 'expo-audio/*'],
            message: 'apps/mobile/src/player/ の player を使う',
          },
        ],
      },
    ],
  },
  overrides: [
    {
      files: ['apps/mobile/**'],
      rules: {
        ...REACT_NATIVE_RULES,
        // React Compiler (experiments.reactCompiler in app.config.ts) memoizes inline props
        'react-doctor/jsx-no-new-object-as-prop': 'off',
        'react-doctor/jsx-no-new-array-as-prop': 'off',
        'react-doctor/jsx-no-new-function-as-prop': 'off',
        'react-doctor/jsx-no-jsx-as-prop': 'off',
      },
    },
    // Electron renderer: React never runs on a server, so browser globals are always there
    {
      files: ['apps/desktop/src/renderer/**'],
      rules: {
        'react-doctor/no-unguarded-browser-global-at-module-scope': 'off',
        'react-doctor/no-unguarded-browser-global-in-render-or-hook-init':
          'off',
      },
    },
    {
      files: ['apps/desktop/src/ui/**', 'apps/mobile/src/player/**'],
      rules: { 'no-restricted-imports': 'off' },
    },
  ],
});
