import * as parts from '@ui-sdk/react/collapsible';
import { expect, test } from 'vitest';

import { Collapsible } from './collapsible.ts';

test('Collapsible exposes every ui-sdk part under its short name', () => {
  expect(Collapsible.Root).toBe(parts.Collapsible);
  expect(Collapsible.Panel).toBe(parts.CollapsiblePanel);
  expect(Object.keys(Collapsible).sort()).toEqual(['Panel', 'Root', 'Trigger']);
});
