import { Text } from 'react-native';

import { IconButton } from '@/components/icon-button';
import { player } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

export function PlayButton({
  playing,
  large = false,
  filled = large,
}: {
  playing: boolean;
  large?: boolean;
  filled?: boolean;
}) {
  return (
    <IconButton
      symbol={playing ? 'pause' : 'play_arrow'}
      label={playing ? '一時停止' : '再生'}
      onPress={player.toggle}
      size={large ? 'playPhone' : 'touch'}
      filled={filled}
    />
  );
}

/** The song that could not be played; usually another one is on by now, so it is named. */
export function FailedSong({
  title,
  lines,
}: {
  title: string;
  lines?: number;
}) {
  const { theme } = useAppTheme();
  return (
    <Text
      accessibilityLiveRegion='polite'
      numberOfLines={lines}
      style={[theme.text.caption, { color: theme.colors.danger }]}
    >
      再生できませんでした：{title}
    </Text>
  );
}
