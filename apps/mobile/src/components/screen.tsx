import { Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useAppTheme } from '@/theme/app-theme';

import type { ReactNode } from 'react';

/** A tab screen: themed background below the status bar, with the screen title. */
export function Screen({
  title,
  children,
}: {
  title: string;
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
      <Text
        accessibilityRole='header'
        style={[theme.text.title, { color: theme.colors.text }]}
      >
        {title}
      </Text>
      {children}
    </SafeAreaView>
  );
}
