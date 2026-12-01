import * as parts from '@ui-sdk/react/alert-dialog';
import { expect, test } from 'vitest';

import { AlertDialog } from './alert-dialog.ts';

test('AlertDialog exposes every ui-sdk part under its short name', () => {
  expect(AlertDialog.Root).toBe(parts.AlertDialog);
  expect(AlertDialog.Content).toBe(parts.AlertDialogContent);
  expect(AlertDialog.Trigger).toBe(parts.AlertDialogTrigger);
  expect(Object.keys(AlertDialog).sort()).toEqual([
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
