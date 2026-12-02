import { copyFile, rename, rm } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import {
  formatOf,
  toTrackTags,
  type AudioFormat,
  type TrackId,
} from '@tonic/core';
import { parseFile, type IAudioMetadata } from 'music-metadata';

import type { TagEdit } from '../../preload/bridge.ts';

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

function expected(before: IAudioMetadata, edit: TagEdit, name: string) {
  const { cover, trackNo, ...text } = edit;
  const common = { ...before.common, ...text };
  if (trackNo !== undefined) common.trackNumber = trackNo ?? undefined;
  if (cover !== undefined)
    common.picture = cover ? [{ format: cover.mime, data: cover.data }] : [];
  return shown({ ...before, common }, name);
}

// loaded on the first edit: bundled, it would add its parse time to every startup
async function tag(copy: string, format: AudioFormat | null, edit: TagEdit) {
  const { ByteVector, File, Id3v2Settings, Picture, PictureType } =
    await import('node-taglib-sharp');
  // keep genres as the text they were, instead of rewriting them as ID3v1 numbers
  Id3v2Settings.useNumericGenres = false;
  const file = File.createFromPath(copy, `taglib/${format}`);
  try {
    const { tag } = file;
    if (edit.title !== undefined) tag.title = edit.title;
    if (edit.artist !== undefined)
      tag.performers = edit.artist ? [edit.artist] : [];
    if (edit.album !== undefined) tag.album = edit.album;
    if (edit.trackNo !== undefined) tag.track = edit.trackNo ?? 0;
    if (edit.cover !== undefined)
      tag.pictures = edit.cover
        ? [
            Picture.fromFullData(
              ByteVector.fromByteArray(edit.cover.data),
              PictureType.FrontCover,
              edit.cover.mime,
              '',
            ),
          ]
        : [];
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
          'ファイルが使用中か読み取り専用です。再生中・一時停止中の曲は、ほかの曲に切り替えてから保存し直してください',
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
  const tmp = `${path}.tonic-tmp`;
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
        edit.trackNo = field as number | null;
        break;
      case 'cover': {
        if (field === null) {
          edit.cover = null;
          break;
        }
        const { mime, data } = field as Record<string, unknown>;
        if (
          (mime !== 'image/jpeg' && mime !== 'image/png') ||
          !(data instanceof Uint8Array)
        )
          throw invalid('cover is not a JPEG or PNG');
        edit.cover = { mime, data };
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
