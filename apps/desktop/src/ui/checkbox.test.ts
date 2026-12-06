import * as parts from '@ui-sdk/react/checkbox';
import { expect, test } from 'vitest';

import { Checkbox } from './checkbox.ts';

test('Checkbox exposes every ui-sdk part under its short name', () => {
  expect(Checkbox.Root).toBe(parts.Checkbox);
  expect(Checkbox.Group).toBe(parts.CheckboxGroup);
  expect(Checkbox.Indicator).toBe(parts.CheckboxIndicator);
  expect(Object.keys(Checkbox).sort()).toEqual(['Group', 'Indicator', 'Root']);
});
