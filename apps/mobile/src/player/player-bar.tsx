import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { Cover } from '@/components/cover';
import { FailedSong, PlayButton } from '@/player/parts';
import { currentSong, progressOf } from '@/player/player';
import { usePlayer, usePositionMs } from '@/player/use-player';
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
        borderTopWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingRight: space[3],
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
            flexDirection: 'row',
            alignItems: 'center',
            gap: space[3],
            paddingLeft: theme.layout.phonePaddingX,
            paddingRight: space[3],
            paddingVertical: space[2],
          }}
        >
          <Cover track={track} style={{ width: theme.sizes.thumb }} />
          <View style={{ flex: 1 }}>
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
          </View>
        </Pressable>
        <PlayButton playing={state.playing} filled />
      </View>
      <Progress durationMs={track.durationMs} />
    </View>
  );
}

/** Its own component, so only the line redraws as the song goes on. */
function Progress({ durationMs }: { durationMs: number }) {
  const { theme } = useAppTheme();
  const fraction = progressOf(usePositionMs(), durationMs);
  return (
    <View
      accessible={false}
      style={{
        height: theme.sizes.miniProgress,
        marginHorizontal: theme.layout.phonePaddingX,
        marginBottom: theme.space[2],
        backgroundColor: theme.colors.line,
      }}
    >
      <View
        style={{
          width: `${fraction * 100}%`,
          height: '100%',
          backgroundColor: theme.colors.text,
        }}
      />
    </View>
  );
}
