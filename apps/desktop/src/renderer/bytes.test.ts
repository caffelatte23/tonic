import { expect, test } from 'vitest';

import { bytes } from './bytes.ts';

test('GB from 1024^3 bytes up, MB below, one decimal each', () => {
  expect(bytes(0)).toBe('0.0 MB');
  expect(bytes(1024 ** 2 * 1.25)).toBe('1.3 MB');
  expect(bytes(1024 ** 3)).toBe('1.0 GB');
  expect(bytes(2.4 * 1024 ** 3)).toBe('2.4 GB');
  expect(bytes(128e9)).toBe('119.2 GB');
});
