import { resolveTheme, type ThemePreference } from '@tonic/tokens';

/** Sets <html data-theme> from the user's setting; "system" follows Windows' light/dark mode. */
export function applyTheme(
  pref: ThemePreference,
  root: HTMLElement = document.documentElement,
) {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = resolveTheme(pref, systemDark ? 'dark' : 'light');
}
