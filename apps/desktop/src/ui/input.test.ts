import * as parts from '@ui-sdk/react/input';
import { expect, test } from 'vitest';

import { Input } from './input.ts';

test('Input exposes every ui-sdk part under its short name', () => {
  expect(Input.Root).toBe(parts.Input);
  expect(Input.Group).toBe(parts.InputGroup);
  expect(Input.Clear).toBe(parts.InputClear);
  expect(Object.keys(Input).sort()).toEqual(['Clear', 'Group', 'Root']);
});
