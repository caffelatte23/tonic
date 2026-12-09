import Slider from '@react-native-community/slider';
import { clock } from '@tonic/core/browse';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { player, usePositionMs } from '@/player/use-player';
import { useAppTheme } from '@/theme/app-theme';

/** Elapsed and remaining time, and the bar above them. Give it the song as key: a drag does not carry over to the next. */
export function SeekBar({ durationMs }: { durationMs: number }) {
  const { theme } = useAppTheme();
  const { colors } = theme;
  const positionMs = usePositionMs();
  const [draggedTo, setDraggedTo] = useState<number | null>(null);
  const dragging = useRef(false);

  const seek = (seconds: number) => {
    dragging.current = false;
    setDraggedTo(null);
    player.seek(seconds * 1000);
  };
  const time = [theme.text.data, { color: colors.textSub }];
  const shownMs = draggedTo === null ? positionMs : draggedTo * 1000;
  return (
    <View>
      <Slider
        accessibilityLabel='再生位置'
        // in seconds; the bar does not follow `value` while a finger is on it
        value={positionMs / 1000}
        maximumValue={Math.max(durationMs / 1000, 1)}
        step={1}
        onSlidingStart={() => {
          dragging.current = true;
        }}
        onValueChange={(seconds) => {
          if (dragging.current) setDraggedTo(seconds);
          // a screen reader moves the bar without a drag
          else seek(seconds);
        }}
        onSlidingComplete={seek}
        minimumTrackTintColor={colors.accent}
        maximumTrackTintColor={colors.control}
        thumbTintColor={colors.text}
        // the bar keeps its thumb this far from its ends
        style={{ marginHorizontal: -theme.space[4] }}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={time}>{clock(shownMs)}</Text>
        <Text style={time}>-{clock(Math.max(durationMs - shownMs, 0))}</Text>
      </View>
    </View>
  );
}
