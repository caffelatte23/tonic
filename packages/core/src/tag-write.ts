import * as v from 'valibot';

import { toTrackTags } from './tags.ts';

import type { AudioFormat, TrackId } from './model.ts';
import type { IAudioMetadata } from 'music-metadata';
import type { IFileAbstraction, IStream } from 'node-taglib-sharp';

export type Cover = { mime: 'image/jpeg' | 'image/png'; data: Uint8Array };

/** music-metadata reads only the low byte of M4A track and disc numbers. */
export const maxTrackNo = 255;
export const maxDiscNo = 255;
export const maxYear = 9999;
export const maxTagTextLength = 1000;

const starts = (data: Uint8Array, magic: number[]) =>
  magic.every((byte, i) => data[i] === byte);

export const invalidCover = 'ジャケットは JPEG か PNG の画像にしてください';

/** A JPEG or PNG cover told by its bytes, whatever type it claims; throws the message the user sees otherwise. */
export function coverOf(data: Uint8Array): Cover {
  if (starts(data, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', data };
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: 'image/png', data };
  throw new Error(invalidCover);
}

const invalid = (what: string) => `library:edit-tags: ${what}`;
const text = (key: string) =>
  v.pipe(
    v.string(invalid(`${key} is not text`)),
    v.maxLength(
      maxTagTextLength,
      invalid(`${key} must be at most ${maxTagTextLength} characters`),
    ),
    v.trim(),
  );
const number = (key: string, label: string, max: number) =>
  v.nullable(
    v.pipe(
      v.message(
        v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
        invalid(`${key} is not a positive integer`),
      ),
      v.maxValue(max, `${label}は 1〜${max} にしてください`),
    ),
  );

/** Only the fields the user changed: an absent field keeps each song's own value. `''` and null clear. */
export const tagEdit = v.pipe(
  v.strictObject(
    {
      title: v.exactOptional(text('title')),
      artist: v.exactOptional(text('artist')),
      album: v.exactOptional(text('album')),
      albumArtist: v.exactOptional(text('albumArtist')),
      genre: v.exactOptional(text('genre')),
      trackNo: v.exactOptional(number('trackNo', '曲番号', maxTrackNo)),
      renumberTracks: v.exactOptional(v.literal(true)),
      discNo: v.exactOptional(number('discNo', 'ディスク番号', maxDiscNo)),
      year: v.exactOptional(number('year', '年', maxYear)),
      cover: v.exactOptional(
        v.nullable(
          v.pipe(
            v.message(
              v.object({ data: v.instance(Uint8Array) }),
              invalid('cover is not bytes'),
            ),
            v.transform(({ data }) => coverOf(data)),
          ),
        ),
      ),
    },
    // the one message serves both of strictObject's issues: not an object, and a key it does not know
    (issue) =>
      invalid(
        issue.expected === 'never'
          ? `unknown field ${String(issue.input)}`
          : 'wants an edit',
      ),
  ),
  v.check((edit) => Object.keys(edit).length > 0, invalid('nothing to change')),
);
export type TagEdit = v.InferOutput<typeof tagEdit>;

/** The arguments of `editTags`: distinct song ids in editor order, and the requested changes. */
export const tagEditRequest = v.pipe(
  v.tuple([
    v.message(
      v.pipe(
        v.array(
          v.pipe(
            v.number(),
            v.safeInteger(),
            v.transform((id) => id as TrackId),
          ),
        ),
        v.nonEmpty(),
        v.check((ids) => new Set(ids).size === ids.length),
      ),
      invalid('wants distinct song ids'),
    ),
    tagEdit,
  ]),
  v.check(
    ([ids, edit]) =>
      ids.length === 1 || !('title' in edit || 'trackNo' in edit),
    invalid('title and trackNo are for one song'),
  ),
  v.check(
    ([ids, edit]) =>
      !edit.renumberTracks || (ids.length > 1 && ids.length <= maxTrackNo),
    invalid(`renumbering requires 2 to ${maxTrackNo} songs`),
  ),
  v.transform(([ids, edit]) => ({ ids, edit })),
);

export type FileTagEdit = Omit<TagEdit, 'renumberTracks'>;

function shown(meta: IAudioMetadata, name: string) {
  return {
    ...toTrackTags(meta, name),
    pictures: meta.common.picture ?? [],
  };
}

// MP4 pictures have no type: the first is the displayed cover.
const isFront = (type: string | undefined) =>
  type === undefined || type === 'Cover (front)';

/** Replacement changes the first front cover. Removal clears all front covers. */
function otherPictures<T>(
  pictures: T[],
  front: (picture: T) => boolean,
  replacing: boolean,
) {
  if (!replacing) return pictures.filter((picture) => !front(picture));
  const index = pictures.findIndex(front);
  return pictures.filter((_, i) => i !== index);
}

function expected(before: IAudioMetadata, edit: FileTagEdit, name: string) {
  const { cover, trackNo, discNo, year, genre, ...text } = edit;
  const common = { ...before.common, ...text };
  if (trackNo !== undefined) common.trackNumber = trackNo ?? undefined;
  if (discNo !== undefined) common.discNumber = discNo ?? undefined;
  if (year !== undefined) common.year = year ?? undefined;
  if (genre !== undefined) common.genres = genre ? [genre] : [];
  if (cover !== undefined) {
    const others = otherPictures(
      common.picture ?? [],
      (p) => isFront(p.type),
      cover !== null,
    );
    common.picture = cover
      ? [{ format: cover.mime, data: cover.data }, ...others]
      : others;
  }
  return shown({ ...before, common }, name);
}

const loadTaglibOnFirstEdit = () => import('node-taglib-sharp');

async function tag(
  copy: IFileAbstraction,
  format: AudioFormat | 'ogg',
  edit: FileTagEdit,
) {
  const { ByteVector, File, Id3v2Settings, Picture, PictureType, TagTypes } =
    await loadTaglibOnFirstEdit();
  // keep genres as the text they were, instead of rewriting them as ID3v1 numbers
  Id3v2Settings.useNumericGenres = false;
  const file = File.createFromAbstraction(copy, `taglib/${format}`);
  try {
    // taglib adds ID3v1 and ID3v2 to every MP3 that lacks them; one with no tag at all gets ID3v2 alone
    if (format === 'mp3') {
      const onDisk = file.tagTypesOnDisk;
      const keep =
        !onDisk || onDisk === TagTypes.Id3v1 ? onDisk | TagTypes.Id3v2 : onDisk;
      file.removeTags(file.tagTypes & ~keep);
    }
    const { tag } = file;
    if (edit.title !== undefined) tag.title = edit.title;
    if (edit.artist !== undefined)
      tag.performers = edit.artist ? [edit.artist] : [];
    if (edit.album !== undefined) tag.album = edit.album;
    if (edit.albumArtist !== undefined)
      tag.albumArtists = edit.albumArtist ? [edit.albumArtist] : [];
    if (edit.genre !== undefined) tag.genres = edit.genre ? [edit.genre] : [];
    if (edit.year !== undefined) tag.year = edit.year ?? 0;
    if (edit.discNo !== undefined) {
      tag.disc = edit.discNo ?? 0;
      if (edit.discNo === null) tag.discCount = 0;
    }
    if (edit.trackNo !== undefined) {
      tag.track = edit.trackNo ?? 0;
      // ID3 and MP4 cannot hold a total without a number: with it, they write track 0
      if (edit.trackNo === null) tag.trackCount = 0;
    }
    if (edit.cover !== undefined) {
      const others = otherPictures(
        tag.pictures,
        (p) => p.type === PictureType.FrontCover,
        edit.cover !== null,
      );
      tag.pictures = edit.cover
        ? [
            Picture.fromFullData(
              ByteVector.fromByteArray(edit.cover.data),
              PictureType.FrontCover,
              edit.cover.mime,
              '',
            ),
            ...others,
          ]
        : others;
    }
    file.save();
  } finally {
    file.dispose();
  }
}

const boxContainers = new Set([
  'moov',
  'udta',
  'meta',
  'ilst',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'edts',
  'dinf',
]);

// Only descend into box containers. The audio payload can contain arbitrary four-byte sequences.
function checkBoxes(stream: IStream, end: number, top = true) {
  const bytes = new Uint8Array(8);
  const header = new DataView(bytes.buffer);
  const invalidBox = new Error('M4A のボックスが壊れているため編集できません');
  function readHeader() {
    if (end - stream.position < 8 || stream.read(bytes, 0, 8) !== 8)
      throw invalidBox;
  }
  while (stream.position < end) {
    const start = stream.position;
    readHeader();
    const type = String.fromCharCode(...bytes.subarray(4));
    if (header.getUint32(4) === 0)
      throw new Error(
        '位置情報が失われるおそれがあるため、この M4A は編集できません',
      );
    if (top && type === 'moof')
      throw new Error('断片化された M4A は編集できません');
    let size = header.getUint32(0);
    if (size === 1) {
      readHeader();
      size = header.getUint32(0) * 2 ** 32 + header.getUint32(4);
    } else if (size === 0) size = end - start;
    const next = start + size;
    if (next > end || next < stream.position) throw invalidBox;
    if (type === 'meta') {
      if (next - stream.position < 4) throw invalidBox;
      stream.position += 4;
    }
    if (boxContainers.has(type)) checkBoxes(stream, next, false);
    stream.position = next;
  }
}

/** Mutates a disposable copy. Only replace the original after this resolves. */
export async function writeAndVerifyTags(
  copy: IFileAbstraction,
  format: AudioFormat | 'ogg',
  name: string,
  edit: FileTagEdit,
  read: () => Promise<IAudioMetadata>,
) {
  if (format === 'm4a') {
    const stream = copy.readStream;
    try {
      checkBoxes(stream, stream.length);
    } finally {
      copy.closeStream(stream);
    }
  }
  const { pictures, ...want } = expected(await read(), edit, name);
  await tag(copy, format, edit);
  const { pictures: actual, ...got } = shown(await read(), name);
  if (
    (Object.keys(want) as (keyof typeof want)[]).some(
      (key) => got[key] !== want[key],
    ) ||
    actual.length !== pictures.length ||
    pictures.some(({ format, data }, i) => {
      const picture = actual[i]!;
      return (
        format !== picture.format ||
        data.length !== picture.data.length ||
        data.some((byte, j) => byte !== picture.data[j])
      );
    })
  )
    throw new Error('書いたタグを読み戻すと、違う値になっていました');
}
