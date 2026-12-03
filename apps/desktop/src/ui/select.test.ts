import * as parts from '@ui-sdk/react/select';
import { expect, test } from 'vitest';

import { Select } from './select.ts';

test('Select exposes ui-sdk parts under their short names', () => {
  expect(Select.Root).toBe(parts.Select);
  expect(Select.Trigger).toBe(parts.SelectTrigger);
  expect(Select.Value).toBe(parts.SelectValue);
  expect(Select.Content).toBe(parts.SelectContent);
  expect(Select.Item).toBe(parts.SelectItem);
});
