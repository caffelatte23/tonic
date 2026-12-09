import * as parts from '@ui-sdk/react/popover';
import { expect, test } from 'vitest';

import { Popover } from './popover.ts';

test('Popover exposes ui-sdk parts under their short names', () => {
  expect(Popover.Root).toBe(parts.Popover);
  expect(Popover.Trigger).toBe(parts.PopoverTrigger);
  expect(Popover.Content).toBe(parts.PopoverContent);
  expect(Popover.Title).toBe(parts.PopoverTitle);
});
