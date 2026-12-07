import { NativeTabs } from 'expo-router/native-tabs';

import { useAppTheme } from '@/theme/app-theme';

export default function TabsLayout() {
  const { theme } = useAppTheme();
  const { colors } = theme;
  const tabLabel = {
    fontFamily: theme.text.label.fontFamily,
    fontSize: theme.text.label.fontSize,
  };
  return (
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
  );
}
