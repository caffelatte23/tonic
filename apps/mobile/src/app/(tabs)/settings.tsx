import { Pressable, Text, View } from 'react-native';

import { Screen } from '@/components/screen';
import { PlayerBar } from '@/player/player-bar';
import { PcSection } from '@/sync/pc-section';
import { useAppTheme } from '@/theme/app-theme';

import type { ThemePreference } from '@tonic/tokens';

const themeOptions: [ThemePreference, string][] = [
  ['system', '端末に合わせる'],
  ['dark', 'ダーク'],
  ['mono', 'ライト'],
];

export default function SettingsScreen() {
  const { theme, pref, choose } = useAppTheme();
  const { colors, space, sizes, radii } = theme;
  return (
    <View style={{ flex: 1 }}>
      <Screen title='設定'>
        <PcSection />
        <View style={{ gap: space[1] }}>
          <Text
            accessibilityRole='header'
            style={[theme.text.section, { color: colors.text }]}
          >
            テーマ
          </Text>
          <View accessibilityRole='radiogroup' accessibilityLabel='テーマ'>
            {themeOptions.map(([value, label]) => {
              const checked = pref === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole='radio'
                  accessibilityState={{ checked }}
                  onPress={() => choose(value)}
                  android_ripple={{ color: colors.selected }}
                  style={{
                    minHeight: sizes.touchLg,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space[3],
                  }}
                >
                  <View
                    style={{
                      padding: space[1],
                      borderWidth: 1,
                      borderRadius: radii.pill,
                      borderColor: checked ? colors.accent : colors.control,
                    }}
                  >
                    <View
                      style={{
                        padding: space[1],
                        borderRadius: radii.pill,
                        backgroundColor: colors.accent,
                        // toggling backgroundColor from transparent drops the rounding on Android
                        opacity: checked ? 1 : 0,
                      }}
                    />
                  </View>
                  <Text style={[theme.text.bodyLg, { color: colors.text }]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Screen>
      <PlayerBar />
    </View>
  );
}
