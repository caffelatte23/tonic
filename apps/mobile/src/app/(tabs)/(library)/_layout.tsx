import { Stack } from 'expo-router';
import { View } from 'react-native';

import { PlayerBar } from '@/player/player-bar';
import { headerOptions, useAppTheme } from '@/theme/app-theme';

// oxlint-disable-next-line react-doctor/only-export-components -- Expo Router reads this from the route module.
export const unstable_settings = { initialRouteName: 'library' };

export default function LibraryLayout() {
  const { colors } = useAppTheme().theme;
  return (
    <View style={{ flex: 1 }}>
      <Stack screenOptions={headerOptions(colors)}>
        <Stack.Screen name='library' options={{ headerShown: false }} />
        <Stack.Screen name='search' options={{ headerShown: false }} />
        <Stack.Screen name='group' />
      </Stack>
      <PlayerBar />
    </View>
  );
}
