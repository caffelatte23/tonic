import { randomUUID } from 'node:crypto';
import { copyFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import {
  formatOf,
  toTrackTags,
  type AudioFormat,
  type TrackId,
} from '@tonic/core';
import { parseFile, type IAudioMetadata } from 'music-metadata';

import { maxTrackNo, type Cover, type TagEdit } from '../../preload/bridge.ts';

/** What the library would show for the file, plus its pictures: everything a write must get right. */
function shown(meta: IAudioMetadata, name: string) {
  return {
    ...toTrackTags(meta, name),
    pictures: (meta.common.picture ?? []).map(({ format, data }) => [
      format,
      Buffer.from(data).toString('base64'),
    ]),
  };
}

// MP4 pictures have no type: each one is a front cover
const isFront = (type: string | undefined) =>
  type === undefined || type === 'Cover (front)';

function expected(before: IAudioMetadata, edit: TagEdit, name: string) {
  const { cover, trackNo, ...text } = edit;
  const common = { ...before.common, ...text };
  if (trackNo !== undefined) common.trackNumber = trackNo ?? undefined;
  if (cover !== undefined) {
    const others = (common.picture ?? []).filter((p) => !isFront(p.type));
    common.picture = cover
      ? [{ format: cover.mime, data: cover.data }, ...others]
      : others;
  }
  return shown({ ...before, common }, name);
}

// loaded on the first edit: bundled, it would add its parse time to every startup
async function tag(copy: string, format: AudioFormat | null, edit: TagEdit) {
  const { ByteVector, File, Id3v2Settings, Picture, PictureType, TagTypes } =
    await import('node-taglib-sharp');
  // keep genres as the text they were, instead of rewriting them as ID3v1 numbers
  Id3v2Settings.useNumericGenres = false;
  const file = File.createFromPath(copy, `taglib/${format}`);
  try {
    // taglib adds ID3v1 and ID3v2 to every MP3 that lacks them; one with no tag at all gets ID3v2 alone
    if (format === 'mp3')
      file.removeTags(file.tagTypes & ~(file.tagTypesOnDisk || TagTypes.Id3v2));
    const { tag } = file;
    if (edit.title !== undefined) tag.title = edit.title;
    if (edit.artist !== undefined)
      tag.performers = edit.artist ? [edit.artist] : [];
    if (edit.album !== undefined) tag.album = edit.album;
    if (edit.trackNo !== undefined) {
      tag.track = edit.trackNo ?? 0;
      // ID3 and MP4 cannot hold a total without a number: with it, they write track 0
      if (edit.trackNo === null) tag.trackCount = 0;
    }
    if (edit.cover !== undefined) {
      const others = tag.pictures.filter(
        (p) => p.type !== PictureType.FrontCover,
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

const inUse = (error: unknown) =>
  ['EBUSY', 'EPERM', 'EACCES'].includes(
    (error as NodeJS.ErrnoException).code ?? '',
  );

/** Renames over the song. A player that has the file open blocks this on Windows, so it gets a few tries. */
async function replace(from: string, to: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (error) {
      if (!inUse(error)) throw error;
      if (attempt === 5)
        throw new Error(
          'ファイルが使用中か読み取り専用です。再生中の曲は、一時停止してから保存し直してください',
        );
      await sleep(100);
    }
  }
}

/**
 * Writes `edit` into a copy next to the song, reads the copy back, and only if it shows exactly what was asked
 * (and everything else as before) renames it over the song. On any failure the song is left as it was.
 */
export async function writeTags(path: string, edit: TagEdit) {
  // short whatever the song is called; the scan skips names starting with ".", and .tmp is no audio
  const tmp = join(dirname(path), `.tonic-${randomUUID()}.tmp`);
  const name = basename(path);
  try {
    const want = expected(await parseFile(path), edit, name);
    await copyFile(path, tmp);
    // the copy's extension says nothing, so the format comes from the song's own name
    await tag(tmp, formatOf(path), edit);
    if (!isDeepStrictEqual(shown(await parseFile(tmp), name), want))
      throw new Error('書いたタグを読み戻すと、違う値になっていました');
    await replace(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw new Error(`書き込めませんでした：${(error as Error).message}`, {
      cause: error,
    });
  }
}

const starts = (data: Uint8Array, magic: number[]) =>
  magic.every((byte, i) => data[i] === byte);

/** A JPEG or PNG told by its bytes: the file's name, or the type the renderer claims, can be wrong. */
export function coverOf(data: Uint8Array): Cover {
  if (starts(data, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', data };
  if (starts(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: 'image/png', data };
  throw new Error('ジャケットは JPEG か PNG の画像にしてください');
}

const invalid = (what: string) => new Error(`library:edit-tags: ${what}`);

/** Checks what the renderer sent. Text is trimmed; title and track number only make sense for one song. */
export function parseTagEdit(
  ids: unknown,
  value: unknown,
): { ids: TrackId[]; edit: TagEdit } {
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    !ids.every(Number.isSafeInteger) ||
    new Set(ids).size !== ids.length
  )
    throw invalid('wants distinct song ids');
  if (typeof value !== 'object' || value === null)
    throw invalid('wants an edit');
  const edit: TagEdit = {};
  for (const [key, field] of Object.entries(value) as [string, unknown][]) {
    switch (key) {
      case 'title':
      case 'artist':
      case 'album':
        if (typeof field !== 'string') throw invalid(`${key} is not text`);
        edit[key] = field.trim();
        break;
      case 'trackNo':
        if (
          field !== null &&
          !(
            typeof field === 'number' &&
            Number.isSafeInteger(field) &&
            field > 0
          )
        )
          throw invalid('trackNo is not a positive integer');
        if (field !== null && field > maxTrackNo)
          throw new Error(`曲番号は 1〜${maxTrackNo} にしてください`);
        edit.trackNo = field;
        break;
      case 'cover': {
        if (field === null) {
          edit.cover = null;
          break;
        }
        const { data } = field as Record<string, unknown>;
        if (!(data instanceof Uint8Array)) throw invalid('cover is not bytes');
        edit.cover = coverOf(data);
        break;
      }
      default:
        throw invalid(`unknown field ${key}`);
    }
  }
  if (Object.keys(edit).length === 0) throw invalid('nothing to change');
  if (ids.length > 1 && ('title' in edit || 'trackNo' in edit))
    throw invalid('title and trackNo are for one song');
  return { ids: ids as TrackId[], edit };
}
