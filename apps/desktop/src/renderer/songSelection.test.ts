import { expect, test } from 'vitest';

import { selectSongs, type SongSelection } from './songSelection.ts';

import type { TrackId } from '@tonic/core';

test('checkbox toggles, a shift range, and select all can select the same songs', () => {
  const tracks = [1, 2, 3].map((number) => ({ id: number as TrackId }));
  const empty: SongSelection = { ids: new Set(), anchor: 0 };
  const all = selectSongs(tracks, empty, 'all', 0);
  const first = selectSongs(tracks, empty, 'toggle', 0);
  const second = selectSongs(tracks, first, 'toggle', 1);
  const third = selectSongs(tracks, second, 'toggle', 2);

  expect(third.ids).toEqual(all.ids);
  expect(selectSongs(tracks, first, 'range', 2).ids).toEqual(all.ids);
  expect(selectSongs(tracks, third, 'range', 0).ids).toEqual(all.ids);
  expect(selectSongs(tracks, all, 'toggle', 1).ids).toEqual(
    new Set([tracks[0]!.id, tracks[2]!.id]),
  );
});
