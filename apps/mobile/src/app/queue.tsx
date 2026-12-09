import { nextRepeat, type Repeat } from '@tonic/core/queue';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon-button';
import { QueueList } from '@/player/queue-list';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

import type { AndroidSymbol } from 'expo-symbols';

const repeatChip: Record<Repeat, string> = {
  off: 'リピート',
  all: '全体をリピート',
  one: '1曲をリピート',
};

/** `tappedAt` is when the button to this screen was pressed, for the log. */
export default function QueueScreen() {
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  const { tappedAt } = useLocalSearchParams();
  const logged = useRef(false);
  const state = usePlayer();
  if (state.status === 'idle') return null;
  const { list, index } = state.order;
  const alone = list.length <= 1;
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
      style={{ flex: 1, gap: space[2], backgroundColor: colors.bg }}
    >
      <Stack.Screen
        options={{
          title: '再生キュー',
          headerRight: alone ? clearOff : clearOn,
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: space[2],
          paddingHorizontal: layout.phonePaddingX,
        }}
      >
        <Chip
          symbol='shuffle'
          label='シャッフル'
          on={state.shuffle}
          disabled={alone && !state.shuffle}
          onPress={() => player.setShuffle(!state.shuffle)}
        />
        <Chip
          symbol={state.repeat === 'one' ? 'repeat_one' : 'repeat'}
          label={repeatChip[state.repeat]}
          on={state.repeat !== 'off'}
          onPress={() => player.setRepeat(nextRepeat[state.repeat])}
        />
      </View>
      <QueueList order={state.order} repeat={state.repeat} />
      {state.cleared !== null && <Undo />}
    </SafeAreaView>
  );
}

function ClearButton({ disabled }: { disabled: boolean }) {
  const { theme } = useAppTheme();
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={player.clear}
      style={{
        minWidth: theme.sizes.touch,
        minHeight: theme.sizes.touch,
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Text style={[theme.text.body, { color: theme.colors.textSub }]}>
        クリア
      </Text>
    </Pressable>
  );
}
const clearOn = () => <ClearButton disabled={false} />;
const clearOff = () => <ClearButton disabled />;

/** A mode the listener turns on and off: filled while on. */
function Chip({
  symbol,
  label,
  on,
  disabled = false,
  onPress,
}: {
  symbol: AndroidSymbol;
  label: string;
  on: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const color = on ? colors.onAccent : colors.text;
  return (
    <Pressable
      accessibilityRole='switch'
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: colors.selected }}
      style={{
        minHeight: theme.sizes.touch,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space[2],
        paddingHorizontal: space[4],
        borderRadius: theme.radii.pill,
        borderWidth: 1,
        borderColor: on ? colors.accent : colors.control,
        backgroundColor: on ? colors.accent : 'transparent',
        overflow: 'hidden',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Icon symbol={symbol} size={space[5]} color={color} />
      <Text style={[theme.text.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

/** Stays while undo can still bring the queue back: until the queue changes again. */
function Undo() {
  const { theme } = useAppTheme();
  const { colors, space, layout } = theme;
  return (
    <View
      accessibilityLiveRegion='polite'
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: layout.phonePaddingX,
        marginBottom: space[3],
        paddingLeft: space[4],
        borderRadius: theme.radii.toast,
        backgroundColor: colors.text,
      }}
    >
      <Text style={[theme.text.body, { flex: 1, color: colors.bg }]}>
        キューをクリアしました
      </Text>
      <Pressable
        accessibilityRole='button'
        onPress={player.undo}
        style={{
          minHeight: theme.sizes.touchLg,
          justifyContent: 'center',
          paddingHorizontal: space[4],
        }}
      >
        <Text style={[theme.text.label, { color: colors.toastAction }]}>
          元に戻す
        </Text>
      </Pressable>
    </View>
  );
}
