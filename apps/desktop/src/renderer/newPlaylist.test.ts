import { newSmartQuery, type PlaylistId } from '@tonic/core';
import { expect, test } from 'vitest';

import { createFromDraft, type Draft } from './newPlaylist.ts';

function fakeTonic() {
  const calls: string[] = [];
  let selection = { playlists: [1 as PlaylistId], albums: [] };
  return {
    calls,
    selection: () => selection,
    tonic: {
      createPlaylist: async (name: string, ids: unknown[]) => {
        calls.push(`manual ${name} ${ids.length}`);
        return 7 as PlaylistId;
      },
      createSmartPlaylist: async (name: string) => {
        calls.push(`smart ${name}`);
        return 8 as PlaylistId;
      },
      syncSelection: async () => selection,
      setSyncSelection: async (next: typeof selection) => {
        calls.push('sync');
        selection = next;
      },
    },
  };
}

const draft: Draft = {
  name: ' 夜更けに ',
  kind: 'smart',
  query: newSmartQuery,
  sync: false,
};

test('作成 makes one smart playlist with the trimmed name and the rule', async () => {
  const fake = fakeTonic();
  expect(await createFromDraft(draft, fake.tonic)).toBe(8);
  expect(fake.calls).toEqual(['smart 夜更けに']);
});

test('a manual one starts empty; a blank name falls back; sync adds it to the phone', async () => {
  const fake = fakeTonic();
  const id = await createFromDraft(
    { ...draft, name: '  ', kind: 'manual', sync: true },
    fake.tonic,
  );
  expect(fake.calls).toEqual(['manual 新しいプレイリスト 0', 'sync']);
  expect(fake.selection().playlists).toEqual([1, id]);
});
