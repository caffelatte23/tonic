import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { emptySelection, type PlaylistId } from '@tonic/core';
import { expect, test } from 'vitest';

import { readSelection, loadSelection, saveSelection } from './selection.ts';

const tempFile = () =>
  join(mkdtempSync(join(tmpdir(), 'tonic-selection-')), 'sync-selection.json');

test('a saved selection reads back, with no temp file left', () => {
  const file = tempFile();
  const selection = {
    playlists: [3, 1] as PlaylistId[],
    albums: ['Aoi Hoshino\u0000Album 1'],
  };
  saveSelection(file, selection);
  expect(loadSelection(file)).toEqual(selection);
  expect(readdirSync(join(file, '..'))).toEqual(['sync-selection.json']);
});

test.each(['', '{', 'null', '{"playlists":[0],"albums":[]}'])(
  'a missing or corrupt file reads as nothing chosen: %j',
  (text) => {
    const file = tempFile();
    expect(loadSelection(file)).toEqual(emptySelection);
    expect(readSelection(file, emptySelection)).toEqual(emptySelection);
    writeFileSync(file, text);
    expect(readSelection(file, emptySelection)).toBeNull();
    expect(loadSelection(file)).toEqual(emptySelection);
  },
);
