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
        ],
      },
    ],
  },
  overrides: [
    { files: ['apps/mobile/**'], rules: REACT_NATIVE_RULES },
    {
      files: ['apps/desktop/src/ui/**'],
      rules: { 'no-restricted-imports': 'off' },
    },
  ],
});
