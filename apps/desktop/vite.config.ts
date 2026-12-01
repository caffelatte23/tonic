import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import electron from 'vite-plugin-electron/simple';

import pkg from './package.json' with { type: 'json' };

// The plugin only externalizes electron and node builtins. Runtime npm packages
// (better-sqlite3 and other native modules) must load from node_modules, while
// workspace packages are TypeScript source and have to be bundled.
const runtimeDeps = Object.entries(pkg.dependencies)
  .filter(([, version]) => !version.startsWith('workspace:'))
  .map(([name]) => name);
const external = (id: string) =>
  runtimeDeps.some((name) => id === name || id.startsWith(`${name}/`));

export default defineConfig({
  // the built renderer is loaded from file://, so asset URLs must be relative
  base: './',
  // the hoisted root node_modules holds the mobile app's React; take this app's copy everywhere
  resolve: { dedupe: ['react', 'react-dom'] },
  plugins: [
    react(),
    electron({
      main: {
        entry: { main: 'src/main/index.ts' },
        vite: { build: { rolldownOptions: { external } } },
      },
      preload: { input: { preload: 'src/preload/index.ts' } },
    }),
  ],
});
