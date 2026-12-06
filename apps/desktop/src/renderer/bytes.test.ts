import { expect, test } from 'vitest';

import { bytes } from './bytes.ts';

test('GB from 10^9 bytes up, MB below, one decimal each, as Android shows them', () => {
  expect(bytes(0)).toBe('0.0 MB');
  expect(bytes(1.25e6)).toBe('1.3 MB');
  expect(bytes(999_949_999)).toBe('999.9 MB');
  expect(bytes(999_999_999)).toBe('1.0 GB');
  expect(bytes(1e9)).toBe('1.0 GB');
  // the XQ-FS44's report: Android's settings say 512 GB with 208 GB used
  expect(bytes(304_244_486_144)).toBe('304.2 GB');
});
