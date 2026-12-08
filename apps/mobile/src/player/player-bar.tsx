import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { IconButton } from '@/components/icon-button';
import { FailedSong, PlayButton } from '@/player/parts';
import { currentSong } from '@/player/player';
import { player, usePlayer } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

/** The song that is on, above the tab bar. Every tab has it as the last thing in its layout. */
export function PlayerBar() {
  const { theme } = useAppTheme();
  const { colors, space } = theme;
  const state = usePlayer();
  if (state.status === 'idle') return null;
  const track = currentSong(state);
  const artist = track.artist ?? track.albumArtist;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingRight: space[3],
        borderTopWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <Pressable
        accessibilityRole='button'
        accessibilityHint='再生画面を開きます'
        onPress={() => router.navigate('/player')}
        android_ripple={{ color: colors.selected }}
        style={{
          flex: 1,
          minHeight: theme.sizes.rowPhone,
          justifyContent: 'center',
          paddingLeft: theme.layout.phonePaddingX,
          paddingRight: space[3],
          paddingVertical: space[2],
        }}
      >
        <Text
          numberOfLines={1}
          style={[theme.text.section, { color: colors.text }]}
        >
          {track.title}
        </Text>
        {state.failed !== null ? (
          <FailedSong title={state.failed} lines={1} />
        ) : (
          artist !== null && (
            <Text
              numberOfLines={1}
              style={[theme.text.caption, { color: colors.textSub }]}
            >
              {artist}
            </Text>
          )
        )}
      </Pressable>
      <PlayButton playing={state.playing} />
      <IconButton symbol='skip_next' label='次の曲' onPress={player.next} />
    </View>
  );
}
