import { Stack } from 'expo-router';

import { LibraryProvider } from '@/library/library-provider';
import { useAppTheme } from '@/theme/app-theme';

export default function LibraryLayout() {
  const { colors } = useAppTheme().theme;
  return (
    <LibraryProvider>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          // each screen shows its own title: a header cuts a long one off
          title: '',
        }}
      >
        <Stack.Screen name='index' options={{ headerShown: false }} />
        <Stack.Screen name='group' />
      </Stack>
    </LibraryProvider>
  );
}
