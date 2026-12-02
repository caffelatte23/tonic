import { defineProject } from 'vitest/config';

export default defineProject({
  // the @/ alias from tsconfig.json, as Metro resolves it in the app
  resolve: { tsconfigPaths: true },
});
