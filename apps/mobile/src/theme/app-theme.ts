import { createContext, use } from 'react';
import { useWindowDimensions } from 'react-native';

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

/** How tall every row of a list is. The text grows with the phone's font size setting, and the row with it. */
export function useRowHeight() {
  const { theme } = useAppTheme();
  const { fontScale } = useWindowDimensions();
  return Math.round(theme.sizes.rowPhone * Math.max(1, fontScale));
}

/** The width of an album's tile, two to a row. */
export function useTileWidth() {
  const { space, layout } = useAppTheme().theme;
  const { width } = useWindowDimensions();
  return (width - layout.phonePaddingX * 2 - space[4]) / 2;
}
