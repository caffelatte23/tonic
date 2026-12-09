import * as parts from '@ui-sdk/react/switch';
import { expect, test } from 'vitest';

import { Switch } from './switch.ts';

test('Switch exposes every ui-sdk part under its short name', () => {
  expect(Switch.Root).toBe(parts.Switch);
  expect(Switch.Thumb).toBe(parts.SwitchThumb);
  expect(Object.keys(Switch).sort()).toEqual(['Root', 'Thumb']);
});
