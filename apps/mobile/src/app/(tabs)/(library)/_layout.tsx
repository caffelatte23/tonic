import { Stack } from 'expo-router';
import { View } from 'react-native';

import { LibraryProvider } from '@/library/library-provider';
import { PlayerBar } from '@/player/player-bar';
import { headerOptions, useAppTheme } from '@/theme/app-theme';

export default function LibraryLayout() {
  const { colors } = useAppTheme().theme;
  return (
    <LibraryProvider>
      <View style={{ flex: 1 }}>
        <Stack screenOptions={headerOptions(colors)}>
          <Stack.Screen name='index' options={{ headerShown: false }} />
          <Stack.Screen name='search' options={{ headerShown: false }} />
          <Stack.Screen name='group' />
        </Stack>
        <PlayerBar />
      </View>
    </LibraryProvider>
  );
}
