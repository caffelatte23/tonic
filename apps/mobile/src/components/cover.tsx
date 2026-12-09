import { generatedCover } from '@tonic/core/cover';
import { coverDesign } from '@tonic/tokens';
import {
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { coverFile } from '@/library/files';
import { useAppTheme } from '@/theme/app-theme';

import type { SyncTrack } from '@tonic/core/sync';

const radiusOf = (value: string) =>
  value.endsWith('%') ? value : Number(value);

/** Decorative artwork. The surrounding text identifies the album. */
export function Cover({
  track,
  style,
  round,
}: {
  track: Pick<SyncTrack, 'album' | 'cover'>;
  style?: StyleProp<ViewStyle>;
  round?: boolean;
}) {
  const { theme } = useAppTheme();
  const { background, foreground, shape } = generatedCover(
    track.album,
    coverDesign.palette,
  );
  const [tl, tr = tl, br = tl, bl = tr] = coverDesign.figureRadius[shape]
    .split(' ')
    .map(radiusOf);
  const art = track.cover ? coverFile(track.cover.id) : null;
  return (
    <View
      accessible={false}
      style={[
        styles.tile,
        {
          backgroundColor: background,
          borderRadius: round ? theme.radii.pill : theme.radii.control,
        },
        style,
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
}

const styles = StyleSheet.create({
  tile: {
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  image: { ...StyleSheet.absoluteFill, width: '100%', height: '100%' },
});
