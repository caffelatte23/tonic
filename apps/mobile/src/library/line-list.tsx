import { memo, useState, type ReactElement, type Ref } from 'react';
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
import { queueFrom, type GroupView, type Line } from '@/library/browse';
import { SongSheet } from '@/library/song-sheet';
import { useAlbumSheet } from '@/library/use-album-sheet';
import { currentSong } from '@/player/player';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme, useRowHeight } from '@/theme/app-theme';

import type { StoredSong } from '@/library/songs';

const keyOf = (line: Line) =>
  line.type === 'group'
    ? `${line.view}:${line.key}`
    : `${line.type}:${line.key}`;

function playNext(track: StoredSong) {
  if (player.playNext(track))
    ToastAndroid.show(`次に再生します：${track.title}`, ToastAndroid.SHORT);
  // it plays now, as after a tap
  else Keyboard.dismiss();
}

/**
 * Songs, groups and headings, edge to edge. A song plays the list from there; a long press opens a sheet with the rest.
 * Fixed-height rows. The song that plays is in the accent color; `ruled`
 * draws a line above each song, and `covers` shows song and album covers.
 */
export function LineList({
  lines,
  header,
  footer,
  ruled = false,
  covers = false,
  searchResults = false,
  onOpen,
  ref,
}: {
  lines: Line[];
  header?: ReactElement;
  footer?: ReactElement;
  ruled?: boolean;
  covers?: boolean;
  searchResults?: boolean;
  onOpen?: (key: string, view: GroupView) => void;
  ref?: Ref<FlatList<Line>>;
}) {
  const height = useRowHeight();
  const state = usePlayer();
  const playingKey =
    state.status === 'idle' ? null : String(currentSong(state).id);
  const [chosen, setChosen] = useState<{
    track: StoredSong;
    /** Deleting it is chosen, and has to be confirmed. */
    confirm: boolean;
  } | null>(null);
  const onChoose = (track: StoredSong, confirm = false) => {
    Keyboard.dismiss();
    setChosen({ track, confirm });
  };
  const onPlay = (key: string) => {
    // the keyboard of the search would cover the player bar
    Keyboard.dismiss();
    const { queue, index } = queueFrom(lines, key);
    void player.play(queue, index);
  };
  const renderLine = ({ item }: { item: Line }) =>
    item.type === 'heading' ? (
      <LineHeading title={item.title} height={height} />
    ) : (
      <LineRow
        line={item}
        height={height}
        ruled={ruled}
        cover={
          covers ? (item.type === 'song' ? item.track : item.cover) : undefined
        }
        searchResults={searchResults}
        playing={item.type === 'song' && item.key === playingKey}
        onPress={
          item.type === 'song'
            ? () => onPlay(item.key)
            : () => onOpen?.(item.key, item.view)
        }
        onChoose={onChoose}
      />
    );
  return (
    <>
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
      {chosen && (
        <SongSheet
          {...chosen}
          onPlayNext={playNext}
          onConfirm={() => onChoose(chosen.track, true)}
          onClose={() => setChosen(null)}
        />
      )}
    </>
  );
}

function LineHeading({ title, height }: { title: string; height: number }) {
  const { theme } = useAppTheme();
  return (
    <View
      style={{
        height,
        justifyContent: 'flex-end',
        paddingBottom: theme.space[2],
        paddingHorizontal: theme.layout.phonePaddingX,
      }}
    >
      <Text
        accessibilityRole='header'
        numberOfLines={1}
        style={[theme.text.section, { color: theme.colors.text }]}
      >
        {title}
      </Text>
    </View>
  );
}

export const LineRow = memo(function LineRow({
  line,
  height,
  ruled = false,
  cover,
  searchResults = false,
  playing = false,
  onPress,
  onChoose,
}: {
  line: Exclude<Line, { type: 'heading' }>;
  height: number;
  ruled?: boolean;
  cover?: StoredSong;
  searchResults?: boolean;
  playing?: boolean;
  onPress: () => void;
  onChoose?: (track: StoredSong, confirm?: boolean) => void;
}) {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const album = useAlbumSheet(line);
  const row = {
    height,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingHorizontal: theme.layout.phonePaddingX,
  } as const;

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
    <>
      <Pressable
        accessibilityRole='button'
        onPress={onPress}
        {...(line.type === 'song'
          ? {
              onLongPress: () => onChoose?.(line.track),
              accessibilityActions: [
                { name: 'playNext', label: '次に再生' },
                { name: 'delete', label: 'スマホから削除' },
              ],
              onAccessibilityAction: ({ nativeEvent: { actionName } }) => {
                if (actionName === 'delete') onChoose?.(line.track, true);
                else playNext(line.track);
              },
            }
          : album.actions)}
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
        {cover && <Cover track={cover} style={{ width: theme.sizes.thumb }} />}
        {texts}
        {line.type === 'song' && !searchResults && (
          <Text style={data}>{line.time}</Text>
        )}
        {searchResults && (
          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: theme.layout.phonePaddingX,
              right: theme.layout.phonePaddingX,
              height: StyleSheet.hairlineWidth,
              backgroundColor: colors.line,
            }}
          />
        )}
      </Pressable>
      {album.sheet}
    </>
  );
});
