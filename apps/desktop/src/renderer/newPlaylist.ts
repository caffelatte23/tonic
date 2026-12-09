import { withPlaylist, type PlaylistId, type SmartQuery } from '@tonic/core';

import type { Bridge } from '../preload/bridge.ts';

/** What the new-playlist screen holds until 「作成」. It lives only in the screen: leaving it saves nothing. */
export type Draft = {
  name: string;
  kind: 'smart' | 'manual';
  query: SmartQuery;
  sync: boolean;
};

export const untitled = '新しいプレイリスト';

/** Makes the playlist the draft describes, and chooses it for the phone when asked. The only write the screen does. */
export async function createFromDraft(
  draft: Draft,
  tonic: Pick<
    Bridge,
    | 'createPlaylist'
    | 'createSmartPlaylist'
    | 'syncSelection'
    | 'setSyncSelection'
  >,
): Promise<PlaylistId> {
  const name = draft.name.trim() || untitled;
  const id =
    draft.kind === 'smart'
      ? await tonic.createSmartPlaylist(name, draft.query)
      : await tonic.createPlaylist(name, []);
  if (draft.sync)
    await tonic.setSyncSelection(
      withPlaylist(await tonic.syncSelection(), id, true),
    );
  return id;
}
