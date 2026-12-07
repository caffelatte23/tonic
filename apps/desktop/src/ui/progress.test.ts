import * as parts from '@ui-sdk/react/progress';
import { expect, test } from 'vitest';

import { Progress } from './progress.ts';

test('Progress exposes every ui-sdk part under its short name', () => {
  expect(Progress.Root).toBe(parts.Progress);
  expect(Progress.Indicator).toBe(parts.ProgressIndicator);
  expect(Object.keys(Progress).sort()).toEqual([
    'Indicator',
    'Label',
    'Root',
    'Track',
    'Value',
  ]);
});
