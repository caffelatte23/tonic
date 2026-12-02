import * as parts from '@ui-sdk/react/menu';
import { expect, test } from 'vitest';

import { Menu } from './menu.ts';

test('Menu exposes ui-sdk parts under their short names', () => {
  expect(Menu.Root).toBe(parts.Menu);
  expect(Menu.Content).toBe(parts.MenuContent);
  expect(Menu.Item).toBe(parts.MenuItem);
});
