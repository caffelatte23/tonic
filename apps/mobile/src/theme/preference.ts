import { isThemePreference, type ThemePreference } from '@tonic/tokens';

export const themeKey = 'theme';

/** The subset of expo-sqlite/kv-store this module uses, so tests can pass a plain Map-backed fake. */
export type KeyValueStore = {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
};

/** Missing, unknown or unreadable values fall back to 'system' instead of failing startup. */
export function readThemePreference(store: KeyValueStore): ThemePreference {
  try {
    const stored = store.getItemSync(themeKey);
    return isThemePreference(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function saveThemePreference(
  store: KeyValueStore,
  pref: ThemePreference,
) {
  store.setItemSync(themeKey, pref);
}
