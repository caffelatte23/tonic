// The PC <-> phone protocol. Every route is under /v1 and needs `Authorization: Bearer <DeviceToken>`,
// except POST /v1/pair and GET /v1/hello.
//   POST /v1/storage    takes PhoneStorage
//   POST /v1/tracks     chosen songs and playlists, plus metadata for songs the phone holds
//   GET  /v1/files/:id  the song's file; its sha256 is the listed `hash`
//   GET  /v1/covers/:id  the resized JPEG; Content-Length verifies the download
//   POST /v1/progress   takes SyncProgress
//   POST /v1/playlist-edit  takes PlaylistEdit; an edit that comes again changes nothing and gets the same receipt
//   POST /v1/plays      takes PlayReport; 204 once every event is stored, and an event that comes again counts once
// The phone imports this as @tonic/core/sync, so it must not import the DB schema.
import * as v from 'valibot';

import { audioFormats, isCoverId } from '../model.ts';
import { normalizeAlbumTag as normalize } from '../tags.ts';
import { parseOrNull, rowId } from '../valid.ts';

import type { ContentHash, CoverId, PlaylistId, TrackId } from '../model.ts';

export { bytes } from '../bytes.ts';
export { formatOf, isCoverId } from '../model.ts';
export type { ContentHash, CoverId, PlaylistId, TrackId } from '../model.ts';

/** One per PC install, a UUID. Tells the phone it reached the PC it paired with, not another one. */
export type PcId = string & { __brand: 'PcId' };
/** Issued to one phone at pairing: 32 random bytes, base64url. The PC keeps only its sha256. */
export type DeviceToken = string & { __brand: 'DeviceToken' };

export const protocolVersion = 2;

const offerPrefix = 'tonic://pair?';
const base64url = v.pipe(v.string(), v.regex(/^[\w-]+$/));
const text = v.pipe(v.string(), v.nonEmpty());
const digits = v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number));

const uuid = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
);
/** A count of bytes or songs. */
const count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

export const pcId = v.pipe(
  uuid,
  v.transform((id) => id as PcId),
);
export const isPcId = (value: unknown): value is PcId => v.is(pcId, value);

/** The name the PC answers to over mDNS, so the phone finds it after its IP address changed. */
export const pcHost = (id: PcId) => `tonic-${id}.local`;

/**
 * What the QR code holds, as a `tonic://pair?…` URL so a plain camera app opens Tonic too. The schema reads
 * the URL's parameters; the code is single use, and the PC forgets it at `expiresAt` (epoch ms).
 */
export const pairingOffer = v.pipe(
  v.object({
    v: v.pipe(
      v.literal(String(protocolVersion)),
      v.transform(() => protocolVersion),
    ),
    pc: pcId,
    host: v.pipe(v.string(), v.regex(/^[a-z0-9.-]+$/i)),
    port: v.pipe(digits, v.minValue(1), v.maxValue(65535)),
    code: base64url,
    exp: digits,
  }),
  v.transform(({ pc, exp, ...offer }) => ({
    ...offer,
    pcId: pc,
    expiresAt: exp,
  })),
);
export type PairingOffer = v.InferOutput<typeof pairingOffer>;

/** What the phone keeps after pairing. */
export type Pairing = {
  pcId: PcId;
  host: string;
  port: number;
  token: DeviceToken;
  pcName: string;
  /** Most recently advertised LAN addresses, newest first. */
  lanAddresses?: string[];
  /** Which PC may identify songs saved before the phone started recording their source. */
  legacyPcId?: PcId | null;
};

export const pairRequest = v.object({
  code: v.string(),
  deviceName: v.string(),
});
export type PairRequest = v.InferOutput<typeof pairRequest>;

export const pairResponse = v.object({
  token: v.pipe(
    base64url,
    v.transform((token) => token as DeviceToken),
  ),
  pcId,
  pcName: text,
});
export type PairResponse = v.InferOutput<typeof pairResponse>;

/** GET /v1/hello?nonce=…: a fresh random value, so an old answer cannot be played back. */
export const helloQuery = v.object({
  nonce: v.pipe(v.string(), v.regex(/^[\w-]{16,64}$/)),
});

/**
 * How the phone knows its PC before it sends the token: any machine can take the PC's address or mDNS name, but
 * only the PC holds the token's hash. One proof per paired phone, the sha256 (hex) of `proofInput`.
 */
export const hello = v.object({
  protocol: v.literal(protocolVersion),
  pcId: v.optional(pcId),
  proofs: v.array(v.string()),
});
/** `tokenHash` is the token's sha256 in hex. */
export const proofInput = (nonce: string, tokenHash: string) =>
  `${nonce}.${tokenHash}`;
export type Hello = v.InferOutput<typeof hello>;

// every value is URL-safe by construction, so neither side encodes or decodes
export const pairingUrl = (offer: PairingOffer) =>
  `${offerPrefix}v=${offer.v}&pc=${offer.pcId}&host=${offer.host}&port=${offer.port}&code=${offer.code}&exp=${offer.expiresAt}`;

/** Null for anything that is not a current offer from this protocol version: malformed, another version, or expired. */
export function parsePairingOffer(
  url: string,
  now = Date.now(),
): PairingOffer | null {
  if (!url.startsWith(offerPrefix)) return null;
  const params = Object.fromEntries(
    url
      .slice(offerPrefix.length)
      .split('&')
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1)];
      }),
  );
  const offer = parseOrNull(pairingOffer, params);
  return offer && offer.expiresAt > now ? offer : null;
}

/** The PC's answer to POST /v1/pair, or null when it is not one. */
export const parsePairResponse = (json: unknown) =>
  parseOrNull(pairResponse, json);

/** The PC's answer to GET /v1/hello, or null when it is not one this version speaks. */
export const parseHello = (json: unknown) => parseOrNull(hello, json);

/**
 * The body of POST /v1/storage, in bytes as the phone reports them: whole and non-negative, free at most total.
 * `songBytes` is what Tonic's songs already take on the phone.
 */
export const phoneStorage = v.pipe(
  v.object({
    freeBytes: count,
    totalBytes: count,
    songBytes: v.optional(count, 0),
  }),
  v.check(({ freeBytes, totalBytes }) => freeBytes <= totalBytes),
);
export type PhoneStorage = v.InferOutput<typeof phoneStorage>;

/** The body of POST /v1/storage, or null when it is not one. */
export const parsePhoneStorage = (json: unknown) =>
  parseOrNull(phoneStorage, json);

const tag = v.nullable(v.string());
const tagNumber = v.nullable(v.number());
const trackId = rowId<TrackId>();
const contentHash = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{64}$/),
  v.transform((hash) => hash as ContentHash),
);

const coverArt = v.object({
  id: v.custom<CoverId>(
    (value) => typeof value === 'string' && isCoverId(value),
  ),
  color: v.pipe(v.string(), v.regex(/^#[0-9a-fA-F]{6}$/)),
});

/** `hash` identifies the audio file. Omitted metadata leaves the phone's value in place. */
export const syncTrack = v.object({
  id: trackId,
  hash: contentHash,
  size: count,
  format: v.picklist(audioFormats),
  title: v.string(),
  artist: tag,
  albumArtist: tag,
  album: tag,
  trackNo: tagNumber,
  discNo: tagNumber,
  year: tagNumber,
  genre: tag,
  durationMs: v.number(),
  cover: v.optional(v.nullable(coverArt)),
  sampleRate: v.optional(tagNumber),
  bitDepth: v.optional(tagNumber),
  playCount: v.optional(v.nullable(count)),
  albumTrackCount: v.optional(v.nullable(count)),
});
export type SyncTrack = v.InferOutput<typeof syncTrack>;

export const trackListRequest = v.object({
  heldTrackIds: v.pipe(v.array(trackId), v.maxLength(200_000)),
});

/** A chosen playlist, whole and in its order, a smart one as its rule picks now. Some songs may not be in `tracks` yet. */
const syncPlaylist = v.object({
  id: rowId<PlaylistId>(),
  name: v.string(),
  trackIds: v.array(trackId),
  smart: v.optional(v.nullable(v.boolean())),
});
export type SyncPlaylist = v.InferOutput<typeof syncPlaylist>;

export const trackList = v.object({
  tracks: v.array(syncTrack),
  lanAddresses: v.optional(v.array(v.pipe(v.string(), v.ipv4()))),
  /** Unselected songs still on the PC. Their audio stays as it is on the phone. */
  metadataOnly: v.optional(v.array(syncTrack)),
  /** Every playlist the phone should have; absent when the PC cannot tell, and then the phone keeps its own. */
  playlists: v.optional(v.array(syncPlaylist)),
});
export type TrackList = v.InferOutput<typeof trackList>;

/** The PC's answer to POST /v1/tracks, or null when anything in it is off. */
export const parseTrackList = (json: unknown) => parseOrNull(trackList, json);

/**
 * The chosen songs whose current version the phone does not hold. A song on the phone that is missing from
 * `wanted` is no reason to touch it.
 */
export const toDownload = (
  wanted: readonly SyncTrack[],
  have: ReadonlyMap<TrackId, ContentHash>,
) => wanted.filter(({ id, hash }) => have.get(id) !== hash);

/**
 * The body of POST /v1/progress. `done`, `total` and `failed` count songs; `bytes` is what was transferred so far,
 * the song on its way included.
 */
export const syncProgress = v.object({
  run: uuid,
  state: v.picklist(['running', 'done', 'stopped', 'cancelled']),
  done: count,
  total: count,
  failed: count,
  bytes: count,
});
export type SyncProgress = v.InferOutput<typeof syncProgress>;

/** The body of POST /v1/plays: what was played and skipped on the phone, as PlayEvents without their source. */
export const playReport = v.object({
  events: v.array(
    v.object({
      id: uuid,
      trackId,
      kind: v.picklist(['play', 'skip']),
      /** epoch ms */
      at: count,
    }),
  ),
});
export type PlayReport = v.InferOutput<typeof playReport>;

// Optional v2 routes. A PC without them still handles ordinary sync.
const songTags = v.object({
  ...v.pick(syncTrack, [
    'title',
    'artist',
    'album',
    'albumArtist',
    'trackNo',
    'discNo',
    'durationMs',
  ]).entries,
  missingTitle: v.optional(v.boolean()),
});
export type SongTags = v.InferOutput<typeof songTags>;
export const phoneTracks = v.array(songTags);
export const hashRequest = v.object({
  hashes: v.pipe(v.array(contentHash), v.maxLength(10000)),
});
export const parseHashIds = (value: unknown) =>
  parseOrNull(v.array(v.nullable(trackId)), value);
export const parseUploaded = (value: unknown) =>
  parseOrNull(v.object({ id: trackId }), value);
export const uploadInfo = v.object({
  fileName: text,
  sha256: v.optional(contentHash),
  artist: tag,
  albumArtist: tag,
  album: tag,
  size: v.nullable(count),
});
export type UploadInfo = v.InferOutput<typeof uploadInfo>;
export const parseUploadInfo = (value: unknown) =>
  parseOrNull(uploadInfo, value);
// Duration tolerance and missing numbers are not transitive. Store exact values and match on lookup.
export function phoneSongKey(song: SongTags) {
  return JSON.stringify({
    title: song.missingTitle ? '' : normalize(song.title),
    artist: normalize(song.artist) ?? null,
    album: normalize(song.album) ?? null,
    albumArtist: null,
    trackNo: song.trackNo,
    discNo: song.discNo,
    durationMs: song.durationMs,
    ...(song.missingTitle && { missingTitle: true }),
  });
}

function tags(song: SongTags) {
  const fields = [song.title, song.artist, song.album].map(normalize);
  return fields.every(Boolean) ? JSON.stringify(fields) : null;
}

// Index a number under itself and a wildcard. Missing phone numbers query the wildcard.
const indexKeys = (n: number | null) => [n, '*'];
const lookupKeys = (n: number | null) => (n === null ? ['*'] : [n, null]);
const tolerance = 2000;

export function missingSongs(
  synced: readonly SongTags[],
  phone: readonly SongTags[],
) {
  return matchingSongs(synced, phone).map((song) => !song);
}

export function matchingSongs<T extends SongTags>(
  synced: readonly T[],
  phone: readonly SongTags[],
) {
  const index = new Map<string, { min: T; max: T }>();
  for (const song of synced) {
    const key = tags(song);
    if (!key) continue;
    const ms = song.durationMs;
    for (const track of indexKeys(song.trackNo)) {
      for (const disc of indexKeys(song.discNo)) {
        const id = `${key}:${track}:${disc}:${Math.floor(ms / tolerance)}`;
        const range = index.get(id);
        if (!range) index.set(id, { min: song, max: song });
        else {
          if (ms < range.min.durationMs) range.min = song;
          if (ms > range.max.durationMs) range.max = song;
        }
      }
    }
  }
  return phone.map((song) => {
    if (song.missingTitle) return null;
    const key = tags(song);
    if (!key) return null;
    const ms = song.durationMs;
    // Every duration in the same bucket matches. Only the nearest edge matters on either side.
    const bucket = Math.floor(ms / tolerance);
    for (const track of lookupKeys(song.trackNo)) {
      for (const disc of lookupKeys(song.discNo)) {
        const prefix = `${key}:${track}:${disc}:`;
        for (const i of [bucket - 1, bucket, bucket + 1]) {
          const range = index.get(prefix + i);
          if (!range) continue;
          const candidate = i < bucket ? range.max : range.min;
          if (Math.abs(candidate.durationMs - ms) <= tolerance)
            return candidate;
        }
      }
    }
    return null;
  });
}

export const maxPlaylistName = 100;
export const phonePlaylist = v.object({
  id: uuid,
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1),
    v.maxLength(maxPlaylistName),
  ),
  songs: v.array(
    v.union([v.object({ id: trackId, pcId: v.nullable(pcId) }), songTags]),
  ),
});
export type PhonePlaylist = v.InferOutput<typeof phonePlaylist>;
export const parsePlaylistReceipt = (value: unknown) =>
  parseOrNull(
    v.object({ playlistId: rowId<PlaylistId>(), dropped: count }),
    value,
  );

const editSongs = v.array(v.union([trackId, songTags]));
/**
 * What the phone changed in a PC playlist between two syncs: its songs before and after, a song that came with the
 * phone by its tags. An edit never changes once a sync took it, so the PC applies each `id` once, and a later save is
 * another edit.
 */
export const playlistEdit = v.object({
  id: uuid,
  playlistId: rowId<PlaylistId>(),
  before: editSongs,
  after: editSongs,
});
export type PlaylistEdit = v.InferOutput<typeof playlistEdit>;

/** `applied` is false when the PC no longer has the playlist; `dropped` counts added songs the PC does not have. */
export const editReceipt = v.object({ applied: v.boolean(), dropped: count });
export type EditReceipt = v.InferOutput<typeof editReceipt>;
export const parseEditReceipt = (value: unknown) =>
  parseOrNull(editReceipt, value);

/**
 * The PC's songs with the phone's edit merged in. A song removed on either side stays out, and one added on both
 * comes once. The phone's order counts only where the PC kept the order from before the edit. Merging the same edit
 * again changes nothing.
 */
export function mergePlaylistEdit<T extends TrackId | string>(
  current: readonly T[],
  { before, after }: { before: readonly T[]; after: readonly T[] },
): T[] {
  const was = new Set(before);
  const now = new Set(after);
  const here = new Set(current);
  const shared = (list: readonly T[]) =>
    list.filter((id) => was.has(id) && now.has(id) && here.has(id));
  const [old, onPc, onPhone] = [before, current, after].map(shared);
  const reordered = (list: T[]) => list.some((id, i) => id !== old![i]);
  const phoneOrder = reordered(onPhone!) && !reordered(onPc!);

  const kept = current.filter((id) => !was.has(id) || now.has(id));
  const [merged, additions] = phoneOrder
    ? // a song added on both sides takes its place on the PC
      [after.filter((id) => was.has(id) === here.has(id)), kept]
    : [kept, after];
  const placed = new Set(merged);
  // what a side added after all the old songs goes after all of them here too, whatever order they are in
  const lastOld = additions.findLast((id) => was.has(id) && placed.has(id));
  const end = merged.findLast((id) => was.has(id));
  let previous: T | undefined;
  for (const id of additions) {
    if (!placed.has(id)) {
      if (was.has(id)) continue;
      // each new song follows the one before it on its own side
      let at = previous === undefined ? 0 : merged.indexOf(previous) + 1;
      // both sides added here: the PC's songs come first
      while (at < merged.length && !now.has(merged[at]!)) at++;
      merged.splice(at, 0, id);
      placed.add(id);
    }
    previous = id === lastOld ? end : id;
  }
  return merged;
}
