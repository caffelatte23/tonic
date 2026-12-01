import { createContext, use } from 'react';

import type { NativeTheme, ThemePreference } from '@tonic/tokens';

export type AppTheme = {
  theme: NativeTheme;
  pref: ThemePreference;
  choose(pref: ThemePreference): void;
};

export const AppThemeContext = createContext<AppTheme | null>(null);

export function useAppTheme() {
  const value = use(AppThemeContext);
  if (!value)
    throw new Error('useAppTheme is only available under the root layout');
  return value;
}
