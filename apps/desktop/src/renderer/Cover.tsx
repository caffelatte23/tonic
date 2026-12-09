import { generatedCover } from '@tonic/core';
import { coverDesign } from '@tonic/tokens';
import { useCallback, useMemo, useState } from 'react';

import { css, cx } from '../../styled-system/css';

import type { TrackRow } from '../preload/bridge.ts';
import type { CoverId } from '@tonic/core';

type Artwork = Pick<TrackRow, 'album' | 'cover'>;
type ImageSize = 480 | 1080;
type Props = {
  className?: string;
  imageSize?: ImageSize;
} & (
  | { track: Artwork; round?: boolean }
  | {
      tiles:
        | readonly [Artwork, Artwork]
        | readonly [Artwork, Artwork, Artwork, Artwork];
      round?: boolean;
    }
);

const square = css({
  display: 'grid',
  placeItems: 'center',
  aspectRatio: '[1]',
  position: 'relative',
  overflow: 'hidden',
});

function EmbeddedCover({ id, size }: { id: CoverId; size: ImageSize }) {
  const [failed, setFailed] = useState(false);
  const useGeneratedCover = useCallback(() => setFailed(true), []);
  return failed ? null : (
    <img
      alt=''
      draggable={false}
      src={`tonic-cover:${id}/${size}`}
      onError={useGeneratedCover}
      className={css({
        position: 'absolute',
        inset: '[0]',
        w: 'full',
        h: 'full',
        objectFit: 'cover',
      })}
    />
  );
}

function Tile({
  track,
  imageSize,
  mosaic = false,
}: {
  track: Artwork;
  imageSize: ImageSize;
  mosaic?: boolean;
}) {
  const { album } = track;
  const { surface, figure } = useMemo(() => {
    const { background, foreground, shape } = generatedCover(
      album,
      coverDesign.palette,
    );
    return {
      surface: { background },
      figure: {
        width: coverDesign.figureSize,
        height: coverDesign.figureSize,
        background: foreground,
        borderRadius: coverDesign.figureRadius[shape],
      },
    };
  }, [album]);
  const id = track.cover?.id;
  return (
    <span
      className={cx(
        square,
        mosaic && css({ aspectRatio: 'auto', minH: '[0]' }),
      )}
      style={surface}
    >
      {!mosaic && <span style={figure} />}
      {id && (
        <EmbeddedCover key={`${id}/${imageSize}`} id={id} size={imageSize} />
      )}
    </span>
  );
}

/** Decorative artwork. The surrounding row or heading names the song or album. */
export function Cover(props: Props) {
  const { className, imageSize = 480 } = props;
  const tileGrid = 'tiles' in props;
  return (
    <span
      aria-hidden='true'
      className={cx(
        css({
          display: 'grid',
          overflow: 'hidden',
          flexShrink: 0,
          aspectRatio: '[1]',
        }),
        props.round ? css({ rounded: 'pill' }) : css({ rounded: 'control' }),
        tileGrid && css({ gridTemplateColumns: '[repeat(2, minmax(0, 1fr))]' }),
        className,
      )}
    >
      {tileGrid ? (
        props.tiles.map((track, index) => (
          <Tile
            key={index}
            track={track}
            imageSize={imageSize}
            mosaic={props.round}
          />
        ))
      ) : (
        <Tile track={props.track} imageSize={imageSize} />
      )}
    </span>
  );
}
