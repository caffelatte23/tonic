import { NativeTabs } from 'expo-router/native-tabs';

import { LibraryProvider } from '@/library/library-provider';
import { useAppTheme } from '@/theme/app-theme';

export default function TabsLayout() {
  const { theme } = useAppTheme();
  const { colors } = theme;
  const fontSize = theme.text.label.fontSize;
  return (
    <LibraryProvider>
      <NativeTabs
        backBehavior='history'
        backgroundColor={colors.bar}
        disableIndicator
        rippleColor={colors.selected}
        iconColor={{ default: colors.textSub, selected: colors.text }}
        labelStyle={{
          default: {
            fontFamily: theme.text.body.fontFamily,
            fontSize,
            color: colors.textSub,
          },
          selected: {
            fontFamily: theme.text.section.fontFamily,
            fontSize,
            color: colors.text,
          },
        }}
      >
        <NativeTabs.Trigger name='(home)'>
          <NativeTabs.Trigger.Icon md='home' />
          <NativeTabs.Trigger.Label>ホーム</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name='(library)'>
          <NativeTabs.Trigger.Icon md='library_music' />
          <NativeTabs.Trigger.Label>ライブラリ</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name='sync'>
          <NativeTabs.Trigger.Icon md='sync' />
          <NativeTabs.Trigger.Label>同期</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    </LibraryProvider>
  );
}
