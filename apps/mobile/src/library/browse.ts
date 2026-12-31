import {
  browser,
  clock,
  discOf,
  playTime,
  searchLibrary,
  views,
  type Group,
} from '@tonic/core/browse';
import { matchingSongs, phoneSongKey, type SongTags } from '@tonic/core/sync';

import { isSynced, type Song } from '@/library/phone-music';
import { songKey } from '@/library/song-id';

import type { Draft, StoredPlay, StoredPlaylist } from '@/library/songs';

export type BrowseView = keyof typeof views | 'playlists';
/** The views that list groups to open. */
export type GroupView = Exclude<BrowseView, 'songs'>;
export type SongGroup = Group<Song>;
export type Find = (view: BrowseView, query: string) => SongGroup[];

/** The group key of a playlist from a PC. */
export const playlistKey = ({
  id,
  pcId,
}: Pick<StoredPlaylist, 'id' | 'pcId'>) => `${pcId ?? ''}:${id}`;

/**
 * The shared views over the phone's songs, and its playlists as groups, in their own order.
 */
export function finder(
  songs: readonly Song[],
  playlists: readonly Omit<StoredPlaylist, 'smart'>[],
  drafts: Draft[] = [],
): Find {
  const find = browser(views, songs);
  const byId = new Map(songs.map((track) => [songKey(track), track]));
  const tagged = [
    ...drafts.flatMap((draft) =>
      draft.songs.flatMap((song) => ('id' in song ? [] : phoneSongKey(song))),
    ),
    ...playlists.flatMap(({ trackIds }) =>
      trackIds.filter((song) => typeof song === 'string'),
    ),
  ];
  const found = new Map<string, Song | null>();
  if (tagged.length) {
    const tags = new Map(songs.map((song) => [phoneSongKey(song), song]));
    for (const key of tagged) found.set(key, tags.get(key) ?? null);
    // each call indexes every synced song, so all playlists share one
    const unmatched = [...found.keys()].filter((key) => !found.get(key));
    if (unmatched.length)
      matchingSongs(
        songs.filter(isSynced),
        unmatched.map((key) => JSON.parse(key) as SongTags),
      ).forEach((match, i) => found.set(unmatched[i]!, match));
  }
  const groups = [
    ...drafts.map((draft): SongGroup => ({
      key: draft.id,
      label: draft.name,
      sub: draft.sentTo ? 'PC から受信待ち' : 'PC に送る前',
      tracks: draft.songs.flatMap(
        (song) =>
          ('id' in song
            ? byId.get(songKey(song))
            : found.get(phoneSongKey(song))) ?? [],
      ),
    })),
    ...playlists.map(({ id, name, pcId, trackIds }): SongGroup => ({
      key: playlistKey({ id, pcId }),
      label: name,
      tracks: trackIds.flatMap((song) => {
        if (typeof song === 'number')
          return byId.get(songKey({ id: song, pcId })) ?? [];
        const track = found.get(song);
        // the PC may have taken it already, before the phone heard so
        const listed =
          track &&
          isSynced(track) &&
          track.pcId === pcId &&
          trackIds.includes(track.id);
        return track && !listed ? track : [];
      }),
    })),
  ];
  return (view, query) => (view === 'playlists' ? groups : find(view, query));
}

/** One line of a list. `key` is the group's key, or the song's id. */
export type Line =
  | { type: 'heading'; key: string; title: string }
  | GroupLine
  | {
      type: 'song';
      key: string;
      track: Song;
      /** Its place in the album; absent where the list is not one album. */
      no?: string;
      title: string;
      sub: string;
      time: string;
    };

type GroupLine = {
  type: 'group';
  view: GroupView;
  key: string;
  title: string;
  sub: string;
  /** An album's song whose cover shows it: one with a cover, if any has one. */
  cover?: Song;
  phoneOnly?: boolean;
};

const joined = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(' · ');

const songCount = ({ tracks }: SongGroup) => `${tracks.length} 曲`;

function artistText(group: SongGroup) {
  // songs without an album count as songs only
  const albums = new Set(
    group.tracks.flatMap(({ album }) => (album === null ? [] : [album])),
  ).size;
  return albums === 0 ? songCount(group) : `${albums} 枚・${songCount(group)}`;
}

const songLine = (track: Song, sub: string | null, no?: string): Line => ({
  type: 'song',
  key: songKey(track),
  track,
  no,
  title: track.title,
  sub: sub ?? '',
  time: clock(track.durationMs),
});

/** Songs from anywhere, each with its artist and album. */
const mixedLines = ({ tracks }: SongGroup) =>
  tracks.map((track) =>
    songLine(track, joined(track.artist ?? track.albumArtist, track.album)),
  );

export const albumTile = (
  group: SongGroup,
  sub: string | null | undefined,
): GroupLine => ({
  type: 'group',
  view: 'albums',
  key: group.key,
  title: group.label,
  sub: sub ?? '',
  ...(!group.tracks.some(isSynced) && { phoneOnly: true }),
  cover: group.tracks.find(({ cover }) => cover) ?? group.tracks[0],
});

/** An artist's albums as tiles; the screen already names the artist, so a tile has only its title. */
export const artistAlbums = (artist: SongGroup): Line[] =>
  browser(views, artist.tracks)('albums', '').map((album) =>
    albumTile(album, null),
  );

export type AlbumLine = GroupLine & { view: 'albums' };

/** The songs without an album are listed as one, but come from anywhere. */
export const isAlbum = (line: Line): line is AlbumLine =>
  line.type === 'group' && line.view === 'albums' && line.key !== '';

/** Only the synced tracks in this album can be deleted. */
export const albumSongs = (find: Find, key: string) =>
  find('albums', '')
    .find((album) => album.key === key)
    ?.tracks.filter(isSynced) ?? [];

export function recentAlbums(find: Find, keys: readonly string[]): SongGroup[] {
  if (keys.length === 0) return [];
  const albums = new Map(find('albums', '').map((album) => [album.key, album]));
  return keys.flatMap((key) => albums.get(key) ?? []);
}

/**
 * An artist's most played songs, at most `limit`, each with its album. A song counts the plays the PC knew at the last
 * sync and the ones on this phone that no PC has confirmed yet; a sync sends those before the songs come, so the PC's
 * count already holds every confirmed one.
 */
export function mostPlayed(
  artist: SongGroup,
  plays: readonly StoredPlay[],
  limit = 5,
  history?: ReadonlyMap<string, { count: number }>,
): Line[] {
  const pending = new Map<string, number>();
  for (const { trackId, kind, pcId } of plays) {
    if (kind !== 'play') continue;
    const key = songKey({ id: trackId, pcId });
    pending.set(key, (pending.get(key) ?? 0) + 1);
  }
  return (
    artist.tracks
      .map((track) => ({
        track,
        count:
          (track.playCount ?? 0) +
          (history?.get(songKey(track))?.count ?? 0) +
          (pending.get(songKey(track)) ?? 0),
      }))
      .filter(({ count }) => count > 0)
      // a tie keeps the artist's order, as sort is stable
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
      .map(({ track }) => songLine(track, track.album))
  );
}

/** A whole view, as the list screen shows it. */
export function viewLines(find: Find, view: BrowseView): Line[] {
  return browseLines(find(view, ''), view);
}

function browseLines(groups: SongGroup[], view: BrowseView): Line[] {
  if (view === 'songs') return groups.flatMap(mixedLines);
  // a tile under its cover names the artist only
  if (view === 'albums')
    return groups.map((group) => albumTile(group, group.sub));
  return groups.map((group) => ({
    type: 'group',
    view,
    key: group.key,
    title: group.label,
    cover: view === 'playlists' ? group.tracks[0] : undefined,
    sub:
      view === 'artists'
        ? artistText(group)
        : joined(group.sub, songCount(group)),
  }));
}

export function searchLines(find: Find, query: string): Line[] {
  const found = searchLibrary(find, query);
  const order = ['songs', 'albums', 'artists', 'playlists'] as const;
  return order.flatMap((view): Line[] => {
    if (found[view].length === 0) return [];
    const heading = {
      type: 'heading',
      key: view,
      title: view === 'playlists' ? 'プレイリスト' : views[view].label,
    } as const;
    return [heading, ...browseLines(found[view], view)];
  });
}

/** What a tap on a song's line plays: the songs of the whole list as it is shown, from that one. */
export function queueFrom(lines: Line[], key: string) {
  const queue = lines.flatMap((line) =>
    line.type === 'song' ? [line.track] : [],
  );
  return { queue, index: queue.findIndex((track) => songKey(track) === key) };
}

/** What a group's screen says above its songs. */
export function groupFacts(view: GroupView, group: SongGroup): string[] {
  if (view === 'artists') return [artistText(group)];
  const ms = group.tracks.reduce((sum, track) => sum + track.durationMs, 0);
  // songs without an album have no artist or year of their own
  if (view === 'playlists' || group.key === '')
    return [joined(songCount(group), playTime(ms))];
  const year = group.tracks.find((track) => track.year !== null)?.year;
  return [joined(group.sub, year?.toString())];
}

/** How many of an album's songs only the PC has: 0 when no song says how many the album has on the PC. */
export function pcOnlyCount({ tracks }: SongGroup): number {
  const onPc = Math.max(
    0,
    ...tracks.map(({ albumTrackCount }) => albumTrackCount ?? 0),
  );
  return Math.max(0, onPc - tracks.filter(isSynced).length);
}

/**
 * An artist's songs under album headings, an album's with numbers and, past one disc, disc headings, or a playlist's
 * in its order.
 */
export function groupLines(view: GroupView, group: SongGroup): Line[] {
  if (view === 'playlists') return mixedLines(group);
  // the screen already names this artist, so only another one is worth a second line
  const named = view === 'artists' ? group.key : group.sub;
  const other = ({ artist }: Song) => (artist === named ? null : artist);

  if (view === 'artists')
    return browser(views, group.tracks)('albums', '').flatMap(
      (album): Line[] => [
        { type: 'heading', key: album.key, title: album.label },
        ...album.tracks.map((track) => songLine(track, other(track))),
      ],
    );

  // songs without an album come from anywhere: their disc and track numbers say nothing together
  if (group.key === '')
    return group.tracks.map((track) => songLine(track, other(track)));
  const manyDiscs = new Set(group.tracks.map(discOf)).size > 1;
  return group.tracks.flatMap((track, index): Line[] => {
    const disc = discOf(track);
    const previous = group.tracks[index - 1];
    const no = track.trackNo?.toString().padStart(2, '0') ?? '';
    const line = songLine(track, other(track), no);
    return manyDiscs && (!previous || discOf(previous) !== disc)
      ? [
          { type: 'heading', key: String(disc), title: `ディスク ${disc}` },
          line,
        ]
      : [line];
  });
}

/**
 * A group's key as a URL parameter. A key is any tag text, and expo-router decodes a parameter once more than it
 * encodes it ("100%25" arrives as "100%"), so the parameter holds only characters that no URL step changes.
 */
const keyParam = (key: string) =>
  Array.from(key, (char) => char.codePointAt(0)!.toString(36)).join('.');

export const groupHref = (view: GroupView, key: string) => ({
  pathname: '/group' as const,
  params: { view, key: keyParam(key) },
});

/** The group that the parameters of `groupHref` name, whole; null when there is none (any more). */
export function openedGroup(
  find: Find,
  { view, key }: { view?: unknown; key?: unknown },
): { view: GroupView; group: SongGroup } | null {
  if (view !== 'artists' && view !== 'albums' && view !== 'playlists')
    return null;
  const group = find(view, '').find((each) => keyParam(each.key) === key);
  return group ? { view, group } : null;
}
