import { generatedCover } from '@tonic/core/cover';
import { coverDesign } from '@tonic/tokens';
import {
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { artworkFile } from '@/library/files';
import { useAppTheme } from '@/theme/app-theme';

import type { SyncTrack } from '@tonic/core/sync';

const radiusOf = (value: string) =>
  value.endsWith('%') ? value : Number(value);

/** Decorative artwork. The surrounding text identifies the album. */
export function Cover({
  track,
  style,
  round,
  glow,
}: {
  track: Pick<SyncTrack, 'album' | 'cover'>;
  style?: StyleProp<ViewStyle>;
  round?: boolean;
  /** A shadow in the cover's own color around it. */
  glow?: boolean;
}) {
  const { theme } = useAppTheme();
  const { background, foreground, shape } = generatedCover(
    track.album,
    coverDesign.palette,
  );
  const [tl, tr = tl, br = tl, bl = tr] = coverDesign.figureRadius[shape]
    .split(' ')
    .map(radiusOf);
  const art = track.cover ? artworkFile(track.cover.id) : null;
  const borderRadius = round ? theme.radii.pill : theme.radii.control;
  const tile = (
    <View
      accessible={false}
      style={[
        styles.tile,
        { backgroundColor: background, borderRadius },
        glow ? styles.fill : style,
      ]}
    >
      <View
        style={{
          width: coverDesign.figureSize,
          aspectRatio: 1,
          backgroundColor: foreground,
          borderTopLeftRadius: tl,
          borderTopRightRadius: tr,
          borderBottomRightRadius: br,
          borderBottomLeftRadius: bl,
        }}
      />
      {art && (
        <Image
          source={{ uri: art.uri }}
          style={styles.image}
          resizeMode='cover'
        />
      )}
    </View>
  );
  if (!glow) return tile;
  const { y, blur, opacity } = coverDesign.glow;
  const alpha = Math.round(opacity * 255)
    .toString(16)
    .padStart(2, '0');
  // outside the tile: its overflow: hidden would clip the shadow
  return (
    <View
      style={[
        {
          aspectRatio: 1,
          borderRadius,
          boxShadow: `0 ${y}px ${blur}px ${track.cover?.color ?? background}${alpha}`,
        },
        style,
      ]}
    >
      {tile}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fill: { width: '100%', height: '100%' },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
});
