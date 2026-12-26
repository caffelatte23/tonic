import { Stack } from 'expo-router';
import { View } from 'react-native';

import { PlayerBar } from '@/player/player-bar';
import { headerOptions, useAppTheme } from '@/theme/app-theme';

export default function HomeLayout() {
  const { colors } = useAppTheme().theme;
  return (
    <View style={{ flex: 1 }}>
      <Stack screenOptions={headerOptions(colors)}>
        <Stack.Screen name='index' options={{ headerShown: false }} />
        <Stack.Screen name='settings' options={{ title: '設定' }} />
        <Stack.Screen name='pc' options={{ title: 'つないでいるPC' }} />
      </Stack>
      <PlayerBar />
    </View>
  );
}
