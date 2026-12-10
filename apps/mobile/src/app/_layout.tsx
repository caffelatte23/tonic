import { nativeTheme, resolveTheme } from '@tonic/tokens';
import { NavigationBar } from 'expo-navigation-bar';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import Storage from 'expo-sqlite/kv-store';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';

import { AppThemeContext, headerOptions } from '@/theme/app-theme';
import { readThemePreference, saveThemePreference } from '@/theme/preference';

export default function RootLayout() {
  // synchronous, so the first frame already has the stored theme
  const [pref, setPref] = useState(() => readThemePreference(Storage));
  const theme = nativeTheme(resolveTheme(pref, useColorScheme()));
  const { colors } = theme;
  const dark = theme.name === 'dark';

  // the root view shows behind screens during tab switches
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.bg);
  }, [colors.bg]);

  const appTheme = {
    theme,
    pref,
    choose(next: typeof pref) {
      saveThemePreference(Storage, next);
      setPref(next);
    },
  };
  const navigationTheme = {
    ...(dark ? DarkTheme : DefaultTheme),
    colors: {
      primary: colors.accent,
      background: colors.bg,
      card: colors.bar,
      text: colors.text,
      border: colors.line,
      notification: colors.accent,
    },
  };

  return (
    <AppThemeContext value={appTheme}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <NavigationBar style={dark ? 'light' : 'dark'} />
        <Stack screenOptions={headerOptions(colors)}>
          <Stack.Screen name='(tabs)' options={{ headerShown: false }} />
          <Stack.Screen
            name='player'
            options={{ animation: 'slide_from_bottom', headerShown: false }}
          />
          <Stack.Screen
            name='pair'
            options={{ animation: 'slide_from_bottom', headerShown: false }}
          />
        </Stack>
      </ThemeProvider>
    </AppThemeContext>
  );
}
