import { nativeTheme, resolveTheme } from '@tonic/tokens';
import { NavigationBar } from 'expo-navigation-bar';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import Storage from 'expo-sqlite/kv-store';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { useColorScheme } from 'react-native';

import { AppThemeContext } from '@/theme/app-theme';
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
  const tabLabel = {
    fontFamily: theme.text.label.fontFamily,
    fontSize: theme.text.label.fontSize,
  };

  return (
    <AppThemeContext value={appTheme}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <NavigationBar style={dark ? 'light' : 'dark'} />
        <NativeTabs
          backgroundColor={colors.bar}
          indicatorColor={colors.selected}
          rippleColor={colors.selected}
          iconColor={{ default: colors.textSub, selected: colors.text }}
          labelStyle={{
            default: { ...tabLabel, color: colors.textSub },
            selected: { ...tabLabel, color: colors.text },
          }}
        >
          <NativeTabs.Trigger name='(library)'>
            <NativeTabs.Trigger.Icon md='library_music' />
            <NativeTabs.Trigger.Label>ライブラリ</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
          <NativeTabs.Trigger name='settings'>
            <NativeTabs.Trigger.Icon md='settings' />
            <NativeTabs.Trigger.Label>設定</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        </NativeTabs>
      </ThemeProvider>
    </AppThemeContext>
  );
}
