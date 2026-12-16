// How a library is grouped, ordered and searched, the same on the PC and the phone. The phone imports this as
// @tonic/core/browse, so it must not import the DB schema.
import { collator } from './smart.ts';
import { albumKey, type AlbumHints } from './tags.ts';

import type { TrackTags } from './model.ts';

export { clock, playTime } from './clock.ts';

/** What the shared views and search read from a song. */
export type BrowseTrack = Pick<
  TrackTags,
  'title' | 'artist' | 'albumArtist' | 'album' | 'trackNo' | 'discNo'
> &
  AlbumHints;

export type Group<T> = {
  key: string;
  label: string;
  /** A second line under the label, such as an album's artist. */
  sub?: string;
  tracks: T[];
};

/** Its name, how a song maps to its group (absent for the flat song list), and song order. */
export type View<T> = {
  label: string;
  grouping?: {
    of: (track: T) => Pick<Group<T>, 'key' | 'label' | 'sub'> | null;
    none: string;
  };
  order: (a: T, b: T) => number;
};

/** Where a text's first character sorts: signs, digits and Latin, then kana, then kanji, then other scripts. */
function scriptRank(text: string) {
  const c = text.codePointAt(0) ?? 0;
  const within = (from: number, to: number) => c >= from && c <= to;
  if (c < 0x370 || within(0x1e00, 0x1eff)) return 0;
  if (
    within(0x3041, 0x3096) ||
    within(0x30a1, 0x30fa) ||
    within(0xff66, 0xff9d)
  )
    return 1;
  if (
    within(0x3400, 0x9fff) ||
    within(0xf900, 0xfaff) ||
    within(0x20000, 0x3ffff)
  )
    return 2;
  if (within(0x370, 0x1fff) || within(0xac00, 0xd7a3)) return 3;
  return 0;
}

/**
 * Japanese order. The rank comes first because Android's collator puts Latin after kanji and the PC's before kana.
 * shortcut: only the first character is ranked, so "ハナEcho" and "ハナレ" can still swap; rank every character if that shows.
 */
export const compareText = (a: string, b: string) =>
  scriptRank(a) - scriptRank(b) || collator.compare(a, b);

type Field<T> = (track: T) => string | number | null;

/** Missing values sort last; numbers by value, text in Japanese order with "2" before "10". */
export const compareBy =
  <T>(...fields: Field<T>[]) =>
  (a: T, b: T) => {
    for (const field of fields) {
      const x = field(a);
      const y = field(b);
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      const order =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : compareText(String(x), String(y));
      if (order !== 0) return order;
    }
    return 0;
  };

export const artistOf = (t: BrowseTrack) =>
  t.derivedAlbumArtist ?? t.albumArtist ?? t.artist;
/** Most single-disc albums carry no disc tag. */
export const discOf = (t: BrowseTrack) => t.discNo ?? t.derivedDiscNo ?? 1;
/** The order inside an album. */
export const inAlbum: Field<BrowseTrack>[] = [
  discOf,
  (t) => t.trackNo,
  (t) => t.title,
];

/** The views both devices have. */
export const views: Record<
  'artists' | 'albums' | 'songs',
  View<BrowseTrack>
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
    order: compareBy((t) => t.album, ...inAlbum),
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
    order: compareBy(...inAlbum),
  },
  songs: {
    label: '曲',
    order: compareBy((t) => t.title, artistOf),
  },
};

/** What search compares: NFKC folds full and half width ("ＡＢＣ", "ﾊﾅﾚ"), then lower case. */
export const normalize = (text: string) => text.normalize('NFKC').toLowerCase();

type SearchView = keyof typeof views | 'playlists';

/** Finds matching songs once, then keeps the full groups they belong to, in browse order. */
export function searchLibrary<T>(
  find: (view: SearchView, query: string) => Group<T>[],
  query: string,
): Record<SearchView, Group<T>[]> {
  const q = normalize(query.trim());
  if (!q) return { songs: [], albums: [], artists: [], playlists: [] };

  const songs = find('songs', query);
  const matches = new Set(songs.flatMap(({ tracks }) => tracks));
  const containsMatch = ({ tracks }: Group<T>) =>
    tracks.some((track) => matches.has(track));
  return {
    songs,
    albums: find('albums', '').filter(containsMatch),
    artists: find('artists', '').filter(containsMatch),
    playlists: find('playlists', '').filter(
      (group) => normalize(group.label).includes(q) || containsMatch(group),
    ),
  };
}

/**
 * Indexes a library load once; the returned function then answers each keystroke with one substring test
 * per song. Songs that match the query, grouped by the view. The flat song list is one group with key ''.
 */
export function browser<T extends BrowseTrack, V extends string>(
  shown: Record<V, View<T>>,
  tracks: readonly T[],
) {
  const keys = new Map(
    tracks.map((t) => [
      t,
      normalize([t.title, t.artist, t.albumArtist, t.album].join('\n')),
    ]),
  );
  const sorted = new Map<V, Group<T>[]>();

  function all(view: V): Group<T>[] {
    const cached = sorted.get(view);
    if (cached) return cached;
    const { label, grouping, order } = shown[view];
    // copies sorted in place: Hermes, the phone's engine, has no toSorted
    const inOrder = [...tracks];
    inOrder.sort(order);
    let groups: Group<T>[];
    if (grouping) {
      const byKey = new Map<string, Group<T>>();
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
      groups = [...byKey.values()];
      groups.sort(
        (a, b) =>
          Number(a.key === '') - Number(b.key === '') ||
          compareText(a.label, b.label) ||
          compareText(a.key, b.key),
      );
    } else {
      groups = [{ key: '', label, tracks: inOrder }];
    }
    sorted.set(view, groups);
    return groups;
  }

  return (view: V, query: string): Group<T>[] => {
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
