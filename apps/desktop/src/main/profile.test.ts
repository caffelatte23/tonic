import { join } from 'node:path';

import { expect, test } from 'vitest';

import { userDataPath } from './profile.ts';

test('uses the original desktop profile unless explicitly overridden', () => {
  expect(userDataPath('roaming')).toBe(join('roaming', '@tonic', 'desktop'));
  expect(userDataPath('roaming', 'isolated')).toBe('isolated');
});
