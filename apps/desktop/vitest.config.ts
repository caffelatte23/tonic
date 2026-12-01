import { defineConfig } from 'vitest/config';

// Exists so vitest does not load vite.config.ts, whose electron plugin would launch the app.
export default defineConfig({});
