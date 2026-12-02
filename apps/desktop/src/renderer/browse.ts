import { albumKey } from '@tonic/core';

import type { TrackRow } from '../preload/bridge.ts';

export type BrowseView = 'artists' | 'albums' | 'songs' | 'genres' | 'folders';

export type Group = {
  key: string;
  label: string;
  /** A second line under the label, such as an album's artist. */
  sub?: string;
  tracks: TrackRow[];
};

type GroupOf = (track: TrackRow) => Pick<Group, 'key' | 'label' | 'sub'> | null;

type Field = (track: TrackRow) => string | number | null;

const collator = new Intl.Collator('ja', { numeric: true });

/** Missing values sort last; numbers by value, text in Japanese order with "2" before "10". */
const compareBy =
  (...fields: Field[]) =>
  (a: TrackRow, b: TrackRow) => {
    for (const field of fields) {
      const x = field(a);
      const y = field(b);
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : collator.compare(String(x), String(y));
      if (order !== 0) return order;
    }
    return 0;
  };

const artistOf = (t: TrackRow) => t.albumArtist ?? t.artist;
const album: Field[] = [
  // most single-disc albums carry no disc tag
  (t) => t.discNo ?? 1,
  (t) => t.trackNo,
  (t) => t.title,
];

/** Each view: its name, how a song maps to its group (absent for the flat song list), and song order. */
export const views: Record<
  BrowseView,
  {
    label: string;
    grouping?: { of: GroupOf; none: string };
    order: (a: TrackRow, b: TrackRow) => number;
  }
> = {
  artists: {
    label: 'アーティスト',
    grouping: {
      of: (t) => {
        const name = artistOf(t);
        return name === null ? null : { key: name, label: name };
      },
      none: '不明なアーティスト',
    },
    order: compareBy((t) => t.album, ...album),
  },
  albums: {
    label: 'アルバム',
    grouping: {
      of: (t) => {
        const key = albumKey(t);
        return key === null || t.album === null
          ? null
          : { key, label: t.album, sub: artistOf(t) ?? undefined };
      },
      none: '不明なアルバム',
    },
    order: compareBy(...album),
  },
  songs: {
    label: '曲',
    order: compareBy((t) => t.title, artistOf),
  },
  genres: {
    label: 'ジャンル',
    grouping: {
      of: (t) => (t.genre === null ? null : { key: t.genre, label: t.genre }),
      none: 'ジャンルなし',
    },
    order: compareBy(artistOf, (t) => t.album, ...album),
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
    order: compareBy(...album),
  },
};

/** What search compares: NFKC folds full and half width ("ＡＢＣ", "ﾊﾅﾚ"), then lower case. */
export const normalize = (text: string) => text.normalize('NFKC').toLowerCase();

/**
 * Indexes a library load once; the returned function then answers each keystroke with one substring test
 * per song. Songs that match the query, grouped by the view. The flat song list is one group with key ''.
 */
export function browser(tracks: TrackRow[]) {
  const keys = new Map(
    tracks.map((t) => [
      t,
      normalize([t.title, t.artist, t.albumArtist, t.album].join('\n')),
    ]),
  );
  const sorted = new Map<BrowseView, Group[]>();

  function all(view: BrowseView): Group[] {
    const cached = sorted.get(view);
    if (cached) return cached;
    const { grouping, order } = views[view];
    const inOrder = tracks.toSorted(order);
    let groups: Group[];
    if (grouping) {
      const byKey = new Map<string, Group>();
      for (const track of inOrder) {
        // '' never comes from a tag (empty tags are null), so it is free for the "unknown" group
        const head = grouping.of(track) ?? { key: '', label: grouping.none };
        let group = byKey.get(head.key);
        if (!group) {
          group = { ...head, tracks: [] };
          byKey.set(head.key, group);
        }
        group.tracks.push(track);
      }
      groups = [...byKey.values()].toSorted(
        (a, b) =>
          Number(a.key === '') - Number(b.key === '') ||
          collator.compare(a.label, b.label) ||
          collator.compare(a.key, b.key),
      );
    } else {
      groups = [{ key: '', label: views[view].label, tracks: inOrder }];
    }
    sorted.set(view, groups);
    return groups;
  }

  return (view: BrowseView, query: string): Group[] => {
    const q = normalize(query.trim());
    if (!q) return all(view);
    return all(view).flatMap((group) => {
      // oxlint-disable-next-line react-doctor/js-set-map-lookups -- a substring test on a string, not an array scan
      const found = group.tracks.filter((t) => keys.get(t)!.includes(q));
      if (found.length === 0) return [];
      return [{ ...group, tracks: found }];
    });
  };
}
