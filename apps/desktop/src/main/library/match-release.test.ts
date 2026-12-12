import * as v from 'valibot';
import { describe, expect, test } from 'vitest';

import { initialLookupChoice, pickedLookupEdits } from '../../tagLookup.ts';
import bootlegJson from './fixtures/bootleg.json';
import firstLoveJson from './fixtures/first-love.json';
import vinylJson from './fixtures/muzai-moratorium-vinyl.json';
import { rankReleases, release } from './match-release.ts';

import type { LookupTrack } from '../../tagLookup.ts';
import type { TrackId } from '@tonic/core';

const bootleg = v.parse(release, bootlegJson);
const firstLove = v.parse(release, firstLoveJson);
const vinyl = v.parse(release, vinylJson);

function localsOf(edition: typeof bootleg): LookupTrack[] {
  return edition.media.flatMap(({ position, tracks }) =>
    tracks.map((track) => ({
      id: (1000 * position + track.position) as TrackId,
      title: track.title,
      taggedTitle: track.title,
      artist: null,
      album: edition.title,
      albumArtist: null,
      genre: null,
      year: null,
      trackNo: track.position,
      discNo: position,
      durationMs: track.length ?? track.recording.length ?? 0,
      hasCover: false,
      readable: true,
    })),
  );
}

describe('MusicBrainz album lookup', () => {
  test('prefers a complete album and keeps only corroborated matches in an incomplete edition', () => {
    const locals = localsOf(bootleg);
    const shorter = structuredClone(bootleg);
    shorter.id = firstLove.id;
    shorter.media[0]!.tracks.pop();
    locals[0]!.taggedTitle = null;
    const [full, partial] = rankReleases(locals, [shorter, bootleg]);
    expect(full!.id).toBe(bootleg.id);
    expect(full!.songs[0]!.changes).toContainEqual({
      field: 'title',
      current: null,
      proposed: bootleg.media[0]!.tracks[0]!.title,
    });
    expect(partial!.songs[0]!.changes).toBeNull();
    expect(partial!.songs[1]!.changes).not.toBeNull();
    expect(partial!.songs.at(-1)!.changes).toBeNull();
  });

  test('tolerates short duration differences and leaves a long mismatch untouched', () => {
    const locals = localsOf(firstLove);
    locals[0]!.durationMs += 2300;
    locals[1]!.durationMs += 8000;
    const [result] = rankReleases(locals, [firstLove]);
    expect(result!.songs[0]!.changes).not.toBeNull();
    expect(result!.songs[1]!.changes).toBeNull();
    expect(
      pickedLookupEdits(
        result!.songs,
        new Map([[locals[1]!.id, new Set(['artist', 'cover'])]]),
        true,
      ),
    ).toEqual([]);
  });

  test('matches by disc and track positions when a release restarts numbering', () => {
    const separate = structuredClone(bootleg);
    const second = separate.media[0]!.tracks.splice(7).map((track, index) => ({
      ...track,
      position: index + 1,
    }));
    separate.media.push({ position: 2, format: 'CD', tracks: second });
    const locals = localsOf(separate);
    locals[7]!.taggedTitle = null;
    const [result, wrongLayout] = rankReleases(locals, [
      bootleg,
      { ...separate, id: firstLove.id },
    ]);
    expect(result!.id).toBe(firstLove.id);
    expect(result!.songs[7]!.changes).toContainEqual({
      field: 'title',
      current: null,
      proposed: second[0]!.title,
    });
    expect(wrongLayout!.songs[7]!.changes).toBeNull();
  });

  test('requires title and position evidence when durations are missing', () => {
    const missing = structuredClone(bootleg);
    missing.media[0]!.tracks[0]!.length = null;
    missing.media[0]!.tracks[0]!.recording.length = null;
    const locals = localsOf(bootleg);
    locals[1]!.durationMs = 0;
    locals[1]!.taggedTitle = null;
    const [result] = rankReleases(locals, [missing]);
    expect(result!.songs[0]!.changes).not.toBeNull();
    expect(result!.songs[1]!.changes).toBeNull();
  });

  test('prefers Japanese track titles over a similarly matching romanized release', () => {
    const romanized = structuredClone(bootleg);
    romanized.id = firstLove.id;
    romanized['text-representation'] = { language: 'jpn', script: 'Latn' };
    for (const track of romanized.media[0]!.tracks)
      track.title = `Track ${track.position}`;
    expect(
      rankReleases(localsOf(bootleg), [romanized, bootleg]).map(({ id }) => id),
    ).toEqual([bootleg.id, firstLove.id]);
  });

  test('uses the original year for a reissue and offers no unregistered genre', () => {
    const noGenre = structuredClone(vinyl);
    noGenre.genres = [];
    noGenre['release-group']!.genres = [];
    for (const track of noGenre.media[0]!.tracks) track.recording.genres = [];
    const [result] = rankReleases(localsOf(vinyl), [noGenre]);
    const changes = result!.songs[0]!.changes!;
    expect(result!.date).toBe('2008-11-28');
    expect(changes).toContainEqual({
      field: 'year',
      current: null,
      proposed: 1999,
    });
    expect(changes.map(({ field }) => field)).not.toContain('genre');
  });

  test('defaults to empty tags and saves only the explicitly selected fields', () => {
    const locals = localsOf(bootleg);
    const first = locals[0]!;
    first.taggedTitle = 'Existing title';
    first.genre = 'Existing genre';
    const [{ songs }] = rankReleases(locals, [bootleg]) as [
      ReturnType<typeof rankReleases>[number],
    ];
    const initial = initialLookupChoice(songs);
    expect(initial.get(first.id)).toContain('artist');
    expect(initial.get(first.id)).not.toContain('title');
    expect(initial.get(first.id)).not.toContain('cover');
    const choice = new Map([
      [first.id, new Set(['title', 'year', 'cover'] as const)],
    ]);
    const edit = { title: bootleg.media[0]!.tracks[0]!.title, year: 2017 };
    expect(pickedLookupEdits(songs, choice, false)).toEqual([
      { id: first.id, edit },
    ]);
    expect(pickedLookupEdits(songs, choice, true)).toEqual([
      { id: first.id, edit, cover: true },
    ]);
  });
});
