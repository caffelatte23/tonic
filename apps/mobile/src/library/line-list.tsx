import { memo, type ReactElement, type Ref } from 'react';
import {
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native';

import { Cover } from '@/components/cover';
import { queueFrom, type Line } from '@/library/browse';
import { currentSong } from '@/player/player';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme, useRowHeight } from '@/theme/app-theme';

import type { StoredSong } from '@/library/songs';

const keyOf = ({ type, key }: Line) => `${type}:${key}`;

function playNext(track: StoredSong) {
  if (player.playNext(track))
    ToastAndroid.show(`次に再生します：${track.title}`, ToastAndroid.SHORT);
  // it plays now, as after a tap
  else Keyboard.dismiss();
}

/**
 * Songs, groups and headings, edge to edge. A song plays the list from there; a long press puts it next in the queue.
 * Every line is as tall, so a long list is laid out without measuring. The song that plays is in the accent color;
 * `ruled` draws a line above each song, and `covers` puts its cover before it.
 */
export function LineList({
  lines,
  header,
  footer,
  ruled = false,
  covers = false,
  onOpen,
  ref,
}: {
  lines: Line[];
  header?: ReactElement;
  footer?: ReactElement;
  ruled?: boolean;
  covers?: boolean;
  /** Called with a group line's key. */
  onOpen?: (key: string) => void;
  ref?: Ref<FlatList<Line>>;
}) {
  const height = useRowHeight();
  const state = usePlayer();
  const playingKey =
    state.status === 'idle' ? null : String(currentSong(state).id);
  const onPlay = (key: string) => {
    // the keyboard of the search would cover the player bar
    Keyboard.dismiss();
    const { queue, index } = queueFrom(lines, key);
    void player.play(queue, index);
  };
  const renderLine = ({ item }: { item: Line }) => (
    <LineRow
      line={item}
      height={height}
      ruled={ruled}
      covers={covers}
      playing={item.type === 'song' && item.key === playingKey}
      onPress={item.type === 'song' ? onPlay : onOpen}
    />
  );
  return (
    <FlatList
      ref={ref}
      data={lines}
      keyExtractor={keyOf}
      renderItem={renderLine}
      getItemLayout={(_, index) => ({
        length: height,
        offset: height * index,
        index,
      })}
      extraData={playingKey}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
      keyboardShouldPersistTaps='handled'
      keyboardDismissMode='on-drag'
      style={{ flex: 1 }}
    />
  );
}

const LineRow = memo(function LineRow({
  line,
  height,
  ruled,
  covers,
  playing,
  onPress,
}: {
  line: Line;
  height: number;
  ruled: boolean;
  covers: boolean;
  playing: boolean;
  onPress?: (key: string) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const row = {
    height,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: theme.layout.phonePaddingX,
  } as const;

  if (line.type === 'heading')
    return (
      <View style={[row, { alignItems: 'flex-end', paddingBottom: space[2] }]}>
        <Text
          accessibilityRole='header'
          numberOfLines={1}
          style={[theme.text.section, { flex: 1, color: colors.text }]}
        >
          {line.title}
        </Text>
      </View>
    );

  const texts = (
    <View style={{ flex: 1 }}>
      <Text
        numberOfLines={1}
        style={[
          theme.text.bodyLg,
          { color: playing ? colors.accent : colors.text },
          playing && { fontFamily: theme.text.section.fontFamily },
        ]}
      >
        {line.title}
      </Text>
      {line.sub !== '' && (
        <Text
          numberOfLines={1}
          style={[theme.text.caption, { color: colors.textSub }]}
        >
          {line.sub}
        </Text>
      )}
    </View>
  );

  const data = [theme.text.data, { color: colors.textSub }];
  const rule = ruled &&
    line.type === 'song' && {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
    };
  return (
    <Pressable
      accessibilityRole='button'
      onPress={() => onPress?.(line.key)}
      {...(line.type === 'song' && {
        onLongPress: () => playNext(line.track),
        accessibilityActions: [{ name: 'playNext', label: '次に再生' }],
        onAccessibilityAction: () => playNext(line.track),
      })}
      android_ripple={{ color: colors.selected }}
      style={[row, rule]}
    >
      {line.type === 'song' && line.no !== undefined && (
        <Text
          style={[
            data,
            { minWidth: space[6] },
            playing && { color: colors.accent },
          ]}
        >
          {line.no}
        </Text>
      )}
      {covers && line.type === 'song' && (
        <Cover track={line.track} style={{ width: theme.sizes.thumb }} />
      )}
      {texts}
      {line.type === 'song' && <Text style={data}>{line.time}</Text>}
    </Pressable>
  );
});
