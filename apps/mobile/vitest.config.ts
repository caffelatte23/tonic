import { defineProject } from 'vitest/config';

export default defineProject({
  // the @/ alias from tsconfig.json, as Metro resolves it in the app
  resolve: { tsconfigPaths: true },
  // so that a test's mock of expo-sqlite reaches Drizzle's own import of it
  test: { server: { deps: { inline: ['drizzle-orm'] } } },
});
