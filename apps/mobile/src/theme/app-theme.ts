import { createContext, use } from 'react';

import type { NativeTheme, ThemePreference } from '@tonic/tokens';

export type AppTheme = {
  theme: NativeTheme;
  pref: ThemePreference;
  choose(pref: ThemePreference): void;
};

export const AppThemeContext = createContext<AppTheme | null>(null);

/** For the screens of a stack. No title: a header cuts a long one off, so each screen shows its own. */
export const headerOptions = (colors: NativeTheme['colors']) => ({
  headerStyle: { backgroundColor: colors.bg },
  headerTintColor: colors.text,
  headerShadowVisible: false,
  title: '',
});

export function useAppTheme() {
  const value = use(AppThemeContext);
  if (!value)
    throw new Error('useAppTheme is only available under the root layout');
  return value;
}
