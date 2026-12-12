import * as v from 'valibot';

import {
  maxDiscNo,
  maxTagTextLength,
  maxTrackNo,
} from '../../preload/bridge.ts';

import type {
  LookupCandidate,
  LookupChange,
  LookupField,
  LookupTrack,
  LookupValues,
} from '../../tagLookup.ts';

const text = v.pipe(v.string(), v.maxLength(maxTagTextLength));
const credit = v.optional(
  v.pipe(
    v.array(v.object({ name: text, joinphrase: v.optional(text, '') })),
    v.maxLength(64),
    v.check(
      (credits) =>
        credits.reduce(
          (length, { name, joinphrase }) =>
            length + name.length + joinphrase.length,
          0,
        ) <= maxTagTextLength,
    ),
  ),
  [],
);
const genres = v.optional(
  v.pipe(
    v.array(v.object({ name: text, count: v.optional(v.number(), 0) })),
    v.maxLength(64),
  ),
  [],
);
const position = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
export const mbid = v.pipe(v.string(), v.uuid());

export const release = v.object({
  id: mbid,
  title: text,
  'artist-credit': credit,
  date: v.nullish(text, ''),
  country: v.nullish(text, ''),
  disambiguation: v.nullish(text, ''),
  'text-representation': v.optional(
    v.object({
      language: v.nullish(text),
      script: v.nullish(text),
    }),
  ),
  'release-group': v.optional(
    v.object({ 'first-release-date': v.nullish(text, ''), genres }),
  ),
  genres,
  media: v.pipe(
    v.array(
      v.object({
        position,
        format: v.nullish(text),
        tracks: v.pipe(
          v.array(
            v.object({
              position,
              title: text,
              length: v.nullish(v.number()),
              'artist-credit': credit,
              recording: v.object({
                length: v.nullish(v.number()),
                genres,
                'artist-credit': credit,
              }),
            }),
          ),
          v.maxLength(maxTrackNo),
        ),
      }),
    ),
    v.maxLength(32),
  ),
});

type Release = v.InferOutput<typeof release>;
type RemoteTrack = Release['media'][number]['tracks'][number] & {
  disc: number;
};

const artist = (credits: v.InferOutput<typeof credit>) =>
  credits
    .map(({ name, joinphrase }) => `${name}${joinphrase}`)
    .join('')
    .trim();

const norm = (text: string) => text.normalize('NFKC').trim().toLowerCase();
// MusicBrainz and local files can differ by encoder padding or a short gap.
const durationToleranceMs = 2500;

function evidence(local: LookupTrack, remote: RemoteTrack) {
  const length = remote.length || remote.recording.length || 0;
  const delta =
    local.durationMs > 0 && length > 0
      ? Math.abs(local.durationMs - length)
      : null;
  return {
    delta,
    title: Boolean(
      local.taggedTitle && norm(local.taggedTitle) === norm(remote.title),
    ),
  };
}

function genreOf(values: v.InferOutput<typeof genres>) {
  return values
    .reduce<(typeof values)[number] | undefined>(
      (best, entry) => (!best || entry.count > best.count ? entry : best),
      undefined,
    )
    ?.name.trim();
}

function changesFor(
  local: LookupTrack,
  remote: RemoteTrack,
  edition: Release,
): LookupChange[] {
  const date = edition['release-group']?.['first-release-date'];
  const year =
    date && /^\d{4}(?:-|$)/.test(date) ? Number(date.slice(0, 4)) : 0;
  const genre =
    genreOf(remote.recording.genres) ||
    genreOf(edition.genres) ||
    genreOf(edition['release-group']?.genres ?? []);
  const albumArtist = artist(edition['artist-credit']);
  const proposed: LookupValues = {
    title: remote.title.trim(),
    artist:
      artist(remote['artist-credit']) ||
      artist(remote.recording['artist-credit']),
    album: edition.title.trim(),
    albumArtist,
    ...(genre && { genre }),
    ...(year > 0 && { year }),
    ...(remote.position <= maxTrackNo && { trackNo: remote.position }),
    ...(remote.disc <= maxDiscNo && { discNo: remote.disc }),
  };
  return (Object.entries(proposed) as [LookupField, string | number][]).flatMap(
    ([field, value]) => {
      const current =
        (field === 'title' ? local.taggedTitle : local[field]) || null;
      return value && current !== value
        ? [{ field, current, proposed: value }]
        : [];
    },
  );
}

function matchRelease(locals: LookupTrack[], edition: Release) {
  const remote = edition.media.flatMap(({ position: disc, tracks }) =>
    tracks.map((track) => ({ ...track, disc })),
  );
  const slot = (disc: number, track: number) => `${disc}:${track}`;
  const remoteSlots = new Map(
    remote.map((track) => [slot(track.disc, track.position), track]),
  );
  const countByDisc = new Map<number, number>();
  const localSlots = new Map<string, number>();
  for (const local of locals) {
    const disc = local.discNo ?? 1;
    countByDisc.set(disc, (countByDisc.get(disc) ?? 0) + 1);
    if (!local.trackNo) continue;
    const key = slot(disc, local.trackNo);
    localSlots.set(key, (localSlots.get(key) ?? 0) + 1);
  }
  const sameLayout =
    locals.length === remote.length &&
    countByDisc.size === edition.media.length &&
    edition.media.every(
      (medium) => countByDisc.get(medium.position) === medium.tracks.length,
    );

  const matches = locals.map((local) => {
    if (!local.readable) return null;
    const key = slot(local.discNo ?? 1, local.trackNo ?? 0);
    const at = remoteSlots.get(key);
    if (at && localSlots.get(key) === 1 && remoteSlots.size === remote.length) {
      const { delta, title } = evidence(local, at);
      if (
        delta !== null &&
        delta <= durationToleranceMs &&
        (sameLayout || title)
      )
        return at;
      if (delta === null && title) return at;
    }
    const identified = remote.filter((track) => {
      const { delta, title } = evidence(local, track);
      return title && delta !== null && delta <= durationToleranceMs;
    });
    return identified.length === 1 ? identified[0]! : null;
  });

  const claims = new Map<RemoteTrack, number>();
  for (const track of matches)
    if (track) claims.set(track, (claims.get(track) ?? 0) + 1);
  let matched = 0;
  let timed = 0;
  const songs = locals.map((local, index) => {
    const match = matches[index];
    const confident = match && claims.get(match) === 1;
    if (confident) {
      matched++;
      if (evidence(local, match).delta !== null) timed++;
    }
    return {
      id: local.id,
      title: local.title,
      hasCover: local.hasCover,
      changes: confident ? changesFor(local, match, edition) : null,
    };
  });

  const representation = edition['text-representation'];
  const trackTitles = remote.map(({ title }) => title).join(' ');
  const japanese =
    /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(trackTitles) ||
    (representation?.script !== 'Latn' &&
      (representation?.language === 'jpn' ||
        (edition.country === 'JP' && /\p{Script=Han}/u.test(trackTitles))));
  const candidate: LookupCandidate = {
    id: edition.id,
    title: edition.title,
    artist: artist(edition['artist-credit']),
    date: edition.date,
    country: edition.country,
    disambiguation: edition.disambiguation,
    media: edition.media.map(({ tracks, format }) => ({
      count: tracks.length,
      format: format ?? '',
    })),
    songs,
  };
  return { candidate, matched, sameLayout, timed, japanese };
}

export function rankReleases(
  locals: LookupTrack[],
  editions: Release[],
): LookupCandidate[] {
  return editions
    .map((edition) => matchRelease(locals, edition))
    .sort(
      (a, b) =>
        b.matched - a.matched ||
        Number(b.sameLayout) - Number(a.sameLayout) ||
        b.timed - a.timed ||
        Number(b.japanese) - Number(a.japanese),
    )
    .map(({ candidate }) => candidate);
}
