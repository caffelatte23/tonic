import panda from '@pandacss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import electron from 'vite-plugin-electron/simple';

// The plugin only externalizes electron and node builtins. Native modules must load
// from node_modules; everything else is bundled, because loading drizzle-orm and
// music-metadata as hundreds of separate ESM files cost about 1 s at startup.
const nativeDeps = ['@parcel/watcher', 'better-sqlite3'];
const external = (id: string) =>
  nativeDeps.some((name) => id === name || id.startsWith(`${name}/`));

export default defineConfig({
  // the built renderer is loaded from file://, so asset URLs must be relative
  base: './',
  plugins: [
    panda(),
    react(),
    electron({
      main: {
        entry: { main: 'src/main/index.ts' },
        vite: { build: { rolldownOptions: { external } } },
      },
      preload: [
        { input: { preload: 'src/preload/index.ts' } },
        {
          input: { 'cover-image': 'src/preload/cover-image.ts' },
          vite: {
            build: {
              rolldownOptions: { output: { entryFileNames: '[name].cjs' } },
            },
          },
        },
      ],
    }),
  ],
});
