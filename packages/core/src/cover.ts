export type CoverPalette = { background: string; foreground: string };

const shapes = ['circle', 'rounded', 'arch', 'square', 'leaf'] as const;
export type CoverShape = (typeof shapes)[number];

/** Picks the same colors and shape for every track with this album name, on either device. */
export function generatedCover(
  album: string | null,
  palette: readonly [CoverPalette, ...CoverPalette[]],
): CoverPalette & { shape: CoverShape } {
  let hash = 2_166_136_261;
  for (const char of album ?? '')
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16_777_619);
  const index = hash >>> 0;
  return {
    ...(palette[index % palette.length] ?? palette[0]),
    shape:
      shapes[Math.floor(index / palette.length) % shapes.length] ?? 'circle',
  };
}
