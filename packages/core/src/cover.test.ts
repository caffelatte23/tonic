import { expect, test } from 'vitest';

import { generatedCover } from './cover.ts';

const palette = [
  { background: '#123456', foreground: '#fedcba' },
  { background: '#abcdef', foreground: '#010203' },
] as const;

test('generated artwork is stable for an album, including Unicode names', () => {
  expect(generatedCover('夜の海🌙', palette)).toEqual({
    ...palette[1],
    shape: 'rounded',
  });
  expect(generatedCover('Night', palette)).not.toEqual(
    generatedCover('夜の海🌙', palette),
  );
});
