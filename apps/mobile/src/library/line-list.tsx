import { useFocusEffect } from 'expo-router';
import {
  memo,
  useCallback,
  useState,
  type ReactElement,
  type Ref,
} from 'react';
import {
  BackHandler,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native';

import { Cover } from '@/components/cover';
import { Icon } from '@/components/icon-button';
import { queueFrom, type GroupView, type Line } from '@/library/browse';
import { DeleteSheet } from '@/library/delete-sheet';
import { isSynced, type Song } from '@/library/phone-music';
import {
  selectedBySource,
  stillListed,
  toggled,
  type Selection,
} from '@/library/selection';
import { MoveStatus, SelectionBar } from '@/library/selection-bar';
import { songKey } from '@/library/song-id';
import { SongSheet } from '@/library/song-sheet';
import { useAlbumSheet } from '@/library/use-album-sheet';
import { currentSong } from '@/player/player';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme, useRowHeight } from '@/theme/app-theme';

import type { PressableProps } from 'react-native';

type RowLine = Exclude<Line, { type: 'heading' }>;

const keyOf = (line: Line) =>
  line.type === 'group'
    ? `${line.view}:${line.key}`
    : `${line.type}:${line.key}`;

function playNext(track: Song) {
  if (player.playNext(track))
    ToastAndroid.show(`次に再生します：${track.title}`, ToastAndroid.SHORT);
  // it plays now, as after a tap
  else Keyboard.dismiss();
}

/**
 * Songs, groups and headings, edge to edge. A song plays the list from there; a long press opens a sheet with the rest.
 * From that sheet songs can be selected for an action together: until that ends, a press selects a song and does nothing else.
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
    state.status === 'idle' ? null : songKey(currentSong(state));
  const [chosen, setChosen] = useState<
    | {
        track: Song;
        /** Deleting it is chosen, and has to be confirmed. */
        confirm: boolean;
      }
    | 'selection'
    | null
  >(null);
  /** The songs selected to be deleted; null is when the list works as usual. */
  const [selection, setSelection] = useState<Selection | null>(null);
  const { synced, phone } = selectedBySource(selection);
  const selecting = selection !== null;
  const endSelection = () => setSelection(null);
  const [listed, setListed] = useState(lines);
  if (listed !== lines) {
    setListed(lines);
    if (selection) setSelection(stillListed(selection, lines));
    // the sheet must not stay open for a song whose id may be another song's now
    if (
      chosen &&
      chosen !== 'selection' &&
      !lines.some(
        (line) => line.type === 'song' && line.key === songKey(chosen.track),
      )
    )
      setChosen(null);
  }
  useFocusEffect(
    useCallback(() => {
      if (!selecting) return;
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        setSelection(null);
        return true;
      });
      return () => {
        back.remove();
        setSelection(null);
      };
    }, [selecting]),
  );
  const onChoose = (track: Song, confirm = false) => {
    Keyboard.dismiss();
    setChosen({ track, confirm });
  };
  const onPlay = (key: string) => {
    // the keyboard of the search would cover the player bar
    Keyboard.dismiss();
    const { queue, index } = queueFrom(lines, key);
    void player.play(queue, index);
  };
  // the same function for every row, so that a row draws again only when it changes
  const onPress = (line: RowLine) => {
    if (line.type === 'group') onOpen?.(line.key, line.view);
    else if (selecting) setSelection((was) => was && toggled(was, line.track));
    else onPlay(line.key);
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
        selecting={selecting}
        disabled={
          selecting &&
          (item.type === 'group' ||
            (isSynced(item.track) ? phone.length > 0 : synced.length > 0))
        }
        selected={item.type === 'song' && selection?.has(songKey(item.track))}
        onPress={onPress}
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
        ListHeaderComponent={
          header && <View {...(selecting && inert)}>{header}</View>
        }
        ListFooterComponent={footer}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        style={{ flex: 1 }}
      />
      {!selection && <MoveStatus />}
      {selection && (
        <SelectionBar
          count={selection.size}
          phone={phone}
          synced={synced.length}
          onCancel={endSelection}
          onDelete={() => setChosen('selection')}
        />
      )}
      {chosen === 'selection' && selection && (
        <DeleteSheet
          ids={synced}
          onClose={() => setChosen(null)}
          onDeleted={endSelection}
        />
      )}
      {chosen && chosen !== 'selection' && (
        <SongSheet
          {...chosen}
          onPlayNext={playNext}
          onSelect={() => {
            setChosen(null);
            setSelection(stillListed(toggled(new Map(), chosen.track), lines));
          }}
          onConfirm={() => onChoose(chosen.track, true)}
          onClose={() => setChosen(null)}
        />
      )}
    </>
  );
}

/** How the header is while songs are being selected. */
const inert = {
  pointerEvents: 'none',
  importantForAccessibility: 'no-hide-descendants',
  style: { opacity: 0.4 },
} as const;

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

type RowProps = {
  line: RowLine;
  height: number;
  ruled?: boolean;
  cover?: Song;
  searchResults?: boolean;
  playing?: boolean;
  /** Songs are being selected; `selected` is whether this one is. */
  disabled?: boolean;
  selecting?: boolean;
  selected?: boolean;
  onPress: (line: RowLine) => void;
  onChoose?: (track: Song, confirm?: boolean) => void;
};

/** What a row does besides its press. */
function rowActions({
  line,
  selecting,
  selected,
  onPress,
  onChoose,
  albumActions,
}: Pick<
  RowProps,
  'line' | 'selecting' | 'selected' | 'onPress' | 'onChoose'
> & {
  albumActions: PressableProps;
}): PressableProps {
  if (line.type === 'group')
    return selecting ? { disabled: true } : albumActions;

  if (selecting)
    return {
      onLongPress: () => onPress(line),
      accessibilityRole: 'checkbox',
      accessibilityState: { checked: selected },
    };
  return {
    onLongPress: () => onChoose?.(line.track),
    accessibilityActions: [
      { name: 'playNext', label: '次に再生' },
      ...(isSynced(line.track)
        ? [{ name: 'delete', label: 'スマホから削除' }]
        : []),
    ],
    onAccessibilityAction: ({ nativeEvent: { actionName } }) => {
      if (actionName === 'delete') onChoose?.(line.track, true);
      else playNext(line.track);
    },
  };
}

function SelectionMark({ selected }: { selected: boolean }) {
  const { colors, space } = useAppTheme().theme;
  return (
    <Icon
      symbol={selected ? 'check_circle' : 'radio_button_unchecked'}
      size={space[6]}
      color={selected ? colors.accent : colors.control}
      filled={selected}
    />
  );
}

function RowTexts({
  title,
  sub,
  playing,
}: {
  title: string;
  sub: string;
  playing: boolean;
}) {
  const { theme } = useAppTheme();
  const { colors } = theme;
  return (
    <View style={{ flex: 1 }}>
      <Text
        numberOfLines={1}
        style={[
          theme.text.bodyLg,
          { color: playing ? colors.accent : colors.text },
          playing && { fontFamily: theme.text.section.fontFamily },
        ]}
      >
        {title}
      </Text>
      {sub !== '' && (
        <Text
          numberOfLines={1}
          style={[theme.text.caption, { color: colors.textSub }]}
        >
          {sub}
        </Text>
      )}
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
  disabled = false,
  selecting = false,
  selected = false,
  onPress,
  onChoose,
}: RowProps) {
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
        onPress={() => onPress(line)}
        {...(disabled
          ? { disabled: true }
          : rowActions({
              line,
              selecting,
              selected,
              onPress,
              onChoose,
              albumActions: album.actions,
            }))}
        android_ripple={{ color: colors.selected }}
        style={[
          row,
          rule,
          selected && { backgroundColor: colors.selected },
          disabled && { opacity: 0.4 },
        ]}
      >
        {selecting && !disabled && <SelectionMark selected={selected} />}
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
        <RowTexts title={line.title} sub={line.sub} playing={playing} />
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
