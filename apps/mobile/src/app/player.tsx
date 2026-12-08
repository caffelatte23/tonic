import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { IconButton } from '@/components/icon-button';
import { FailedSong, PlayButton } from '@/player/parts';
import { currentSong } from '@/player/player';
import { SeekBar } from '@/player/seek-bar';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

export default function PlayerScreen() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const state = usePlayer();
  if (state.status === 'idle') return null;
  const track = currentSong(state);
  const artist = track.artist ?? track.albumArtist;
  const sub = [theme.text.body, { color: colors.textSub }];
  return (
    <SafeAreaView
      edges={['bottom']}
      style={{
        flex: 1,
        justifyContent: 'center',
        gap: space[8],
        padding: theme.layout.phonePaddingX,
        backgroundColor: colors.bg,
      }}
    >
      <View style={{ gap: space[1] }}>
        <Text
          accessibilityRole='header'
          numberOfLines={4}
          style={[theme.text.titleDetail, { color: colors.text }]}
        >
          {track.title}
        </Text>
        {artist !== null && (
          <Text numberOfLines={2} style={sub}>
            {artist}
          </Text>
        )}
        {track.album !== null && (
          <Text numberOfLines={2} style={sub}>
            {track.album}
          </Text>
        )}
        {state.failed !== null && <FailedSong title={state.failed} />}
      </View>
      <SeekBar key={track.id} durationMs={track.durationMs} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space[8],
        }}
      >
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
      </View>
    </SafeAreaView>
  );
}
