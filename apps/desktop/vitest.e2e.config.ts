import { defineConfig } from 'vitest/config';

// Drives the built app (run through `pnpm e2e`), so it stays out of `vitest run` and the pre-commit hook.
export default defineConfig({
  test: {
    include: ['e2e/**/*.e2e.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
    silent: false, // print the startup timings
  },
});
