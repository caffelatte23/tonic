import { useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { QueueList } from '@/player/queue-list';
import { usePlayer } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

/** `tappedAt` is when the button to this screen was pressed, for the log. */
export default function QueueScreen() {
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  const { tappedAt } = useLocalSearchParams();
  const logged = useRef(false);
  const state = usePlayer();
  if (state.status === 'idle') return null;
  const { list, index } = state.order;
  return (
    <SafeAreaView
      edges={['bottom']}
      onLayout={() => {
        if (logged.current) return;
        logged.current = true;
        // shows in logcat (ReactNativeJS), release builds included
        console.log(
          `[queue] ${list.length - index} songs shown ${Math.round(performance.now() - Number(tappedAt))} ms`,
        );
      }}
      style={{ flex: 1, gap: space[4], backgroundColor: colors.bg }}
    >
      <View style={{ gap: space[1], paddingHorizontal: layout.phonePaddingX }}>
        <Text
          accessibilityRole='header'
          style={[theme.text.titleDetail, { color: colors.text }]}
        >
          キュー
        </Text>
        <Text style={[theme.text.body, { color: colors.textSub }]}>
          あと {list.length - index - 1} 曲
        </Text>
      </View>
      <QueueList order={state.order} />
    </SafeAreaView>
  );
}
