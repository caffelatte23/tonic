import * as parts from '@ui-sdk/react/radio';
import { expect, test } from 'vitest';

import { Radio } from './radio.ts';

test('Radio exposes every ui-sdk part under its short name', () => {
  expect(Radio.Root).toBe(parts.Radio);
  expect(Radio.Group).toBe(parts.RadioGroup);
  expect(Radio.Indicator).toBe(parts.RadioIndicator);
  expect(Object.keys(Radio).sort()).toEqual(['Group', 'Indicator', 'Root']);
});
