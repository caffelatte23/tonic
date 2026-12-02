import * as parts from '@ui-sdk/react/dialog';
import { expect, test } from 'vitest';

import { Dialog } from './dialog.ts';

test('Dialog exposes every ui-sdk part under its short name', () => {
  expect(Dialog.Root).toBe(parts.Dialog);
  expect(Dialog.Content).toBe(parts.DialogContent);
  expect(Object.keys(Dialog).sort()).toEqual([
    'Backdrop',
    'Close',
    'Content',
    'Description',
    'Root',
    'Shortcut',
    'Title',
    'Trigger',
  ]);
});
