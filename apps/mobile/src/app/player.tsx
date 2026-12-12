import { views } from '@tonic/core/browse';
import { nextRepeat, repeatLabel } from '@tonic/core/queue';
import { audioFormatLabel } from '@tonic/core/tags';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Cover } from '@/components/cover';
import { IconButton } from '@/components/icon-button';
import { groupHref } from '@/library/browse';
import { songKey } from '@/library/song-id';
import { FailedSong, PlayButton } from '@/player/parts';
import { currentSong } from '@/player/player';
import { SeekBar } from '@/player/seek-bar';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

export default function PlayerScreen() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const state = usePlayer();
  // the cover is as wide as the screen, but gives way to the text and buttons when they need the height
  const [coverSize, setCoverSize] = useState(0);
  if (state.status === 'idle') return null;
  const track = currentSong(state);
  const artist = track.artist ?? track.albumArtist;
  const albumKey = views.albums.grouping?.of(track)?.key;
  const artistKey = views.artists.grouping?.of(track)?.key;
  const open = (view: 'albums' | 'artists', key: string) => {
    router.back();
    router.navigate(groupHref(view, key));
  };
  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={{
        flex: 1,
        gap: space[6],
        paddingHorizontal: theme.layout.phonePaddingX,
        paddingBottom: space[6],
        backgroundColor: colors.bg,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: theme.layout.phoneHeader,
          marginHorizontal: -space[3],
        }}
      >
        <IconButton
          symbol='keyboard_arrow_down'
          label='閉じる'
          onPress={router.back}
        />
        <Pressable
          accessibilityRole='link'
          disabled={albumKey === undefined}
          onPress={() => albumKey !== undefined && open('albums', albumKey)}
          style={{ flex: 1 }}
        >
          <Text
            numberOfLines={1}
            style={[
              theme.text.caption,
              { color: colors.textSub, textAlign: 'center' },
            ]}
          >
            {track.album}
          </Text>
        </Pressable>
        <IconButton
          symbol='notes'
          label='キュー'
          onPress={() =>
            router.navigate({
              pathname: '/queue',
              params: { tappedAt: performance.now() },
            })
          }
        />
      </View>
      <View
        onLayout={({ nativeEvent: { layout } }) =>
          setCoverSize(Math.min(layout.width, layout.height))
        }
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
      >
        {coverSize > 0 && (
          <Cover track={track} glow style={{ width: coverSize }} />
        )}
      </View>
      <View style={{ gap: space[1] }}>
        <Text
          accessibilityRole='header'
          numberOfLines={2}
          style={[theme.text.titleDetail, { color: colors.text }]}
        >
          {track.title}
        </Text>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: space[3] }}
        >
          <Pressable
            accessibilityRole='link'
            disabled={artistKey === undefined}
            onPress={() =>
              artistKey !== undefined && open('artists', artistKey)
            }
            style={{ flex: 1 }}
          >
            <Text
              numberOfLines={1}
              style={[theme.text.body, { color: colors.textSub }]}
            >
              {artist}
            </Text>
          </Pressable>
          <Text style={[theme.text.data, { color: colors.textSub }]}>
            {audioFormatLabel({
              format: track.format,
              sampleRate: track.sampleRate ?? null,
              bitDepth: track.bitDepth ?? null,
            })}
          </Text>
        </View>
        {state.failed !== null && <FailedSong title={state.failed} />}
      </View>
      <SeekBar key={songKey(track)} durationMs={track.durationMs} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <IconButton
          symbol={state.repeat === 'one' ? 'repeat_one' : 'repeat'}
          label={repeatLabel[state.repeat]}
          on={state.repeat !== 'off'}
          onPress={() => player.setRepeat(nextRepeat[state.repeat])}
        />
        <IconButton
          symbol='skip_previous'
          label='前の曲'
          onPress={player.previous}
          size='touchLg'
        />
        <PlayButton playing={state.playing} large />
        <IconButton
          symbol='skip_next'
          label='次の曲'
          onPress={player.next}
          size='touchLg'
        />
        <IconButton
          symbol='shuffle'
          label='シャッフル'
          on={state.shuffle}
          onPress={() => player.setShuffle(!state.shuffle)}
        />
      </View>
    </SafeAreaView>
  );
}
