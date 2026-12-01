import type { ThemePreference } from '@tonic/tokens';

/** What the preload exposes to the renderer as `window.tonic`. */
export type Bridge = {
  initialTheme: ThemePreference;
  setTheme(pref: ThemePreference): Promise<void>;
};

declare global {
  interface Window {
    tonic: Bridge;
  }
}
