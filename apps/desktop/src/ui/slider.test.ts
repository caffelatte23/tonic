import * as parts from '@ui-sdk/react/slider';
import { expect, test } from 'vitest';

import { Slider } from './slider.ts';

test('Slider exposes every ui-sdk part under its short name', () => {
  expect(Slider.Root).toBe(parts.Slider);
  expect(Slider.Thumb).toBe(parts.SliderThumb);
  expect(Object.keys(Slider).sort()).toEqual([
    'Control',
    'Indicator',
    'Root',
    'Thumb',
    'Track',
    'Value',
  ]);
});
