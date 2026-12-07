import {
  artistOf,
  compareBy,
  inAlbum,
  views as shared,
  type View,
} from '@tonic/core/browse';

import type { TrackRow } from '../preload/bridge.ts';

export type BrowseView = keyof typeof shared | 'genres' | 'folders';

/** The PC's views: the ones the phone has too, and two more. */
export const views: Record<BrowseView, View<TrackRow>> = {
  ...shared,
  genres: {
    label: 'ジャンル',
    grouping: {
      of: (t) => (t.genre === null ? null : { key: t.genre, label: t.genre }),
      none: 'ジャンルなし',
    },
    order: compareBy(artistOf, (t) => t.album, ...inAlbum),
  },
  folders: {
    label: 'フォルダ',
    grouping: {
      // the folder's own name, and where it sits under its music folder: a full path is cut off before
      // the part that differs, and a path inside the music folder alone is ambiguous with two of them
      of: ({ root, folder }) => {
        const sep = root.includes('\\') ? '\\' : '/';
        // a drive root such as D:\ has no name of its own: call it D:
        const rootName =
          root.slice(root.lastIndexOf(sep) + 1) || root.slice(0, -1);
        const key = `${root}\u0000${folder}`;
        if (!folder) return { key, label: rootName, sub: root };
        const parts = folder.split('/');
        const label = parts.pop()!;
        return { key, label, sub: [rootName, ...parts].join(sep) };
      },
      none: 'フォルダなし',
    },
    order: compareBy(...inAlbum),
  },
};
