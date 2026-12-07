import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/theme/app-theme';

import type { ReactNode } from 'react';

/** A tab screen: themed background below the status bar, with the screen title and an action to its right. */
export function Screen({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { theme } = useAppTheme();
  return (
    <SafeAreaView
      edges={['top']}
      style={{
        flex: 1,
        gap: theme.space[6],
        paddingHorizontal: theme.layout.phonePaddingX,
        paddingTop: theme.layout.phonePaddingTop,
        backgroundColor: theme.colors.bg,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.space[3],
        }}
      >
        <Text
          accessibilityRole='header'
          style={[theme.text.title, { flex: 1, color: theme.colors.text }]}
        >
          {title}
        </Text>
        {action}
      </View>
      {children}
    </SafeAreaView>
  );
}
