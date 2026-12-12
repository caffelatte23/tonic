import { copyFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import {
  formatOf,
  toTrackTags,
  type AudioFormat,
  parseOrThrow,
} from '@tonic/core';
import { parseFile, type IAudioMetadata } from 'music-metadata';

import { tagEditRequest, type TagEdit } from '../../preload/bridge.ts';
import { unscannedTempName } from './scan.ts';

export type FileTagEdit = Omit<TagEdit, 'renumberTracks'>;

function shown(meta: IAudioMetadata, name: string) {
  return {
    ...toTrackTags(meta, name),
    pictures: (meta.common.picture ?? []).map(({ format, data }) => [
      format,
      Buffer.from(data).toString('base64'),
    ]),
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
  copy: string,
  format: AudioFormat | null,
  edit: FileTagEdit,
) {
  const { ByteVector, File, Id3v2Settings, Picture, PictureType, TagTypes } =
    await loadTaglibOnFirstEdit();
  // keep genres as the text they were, instead of rewriting them as ID3v1 numbers
  Id3v2Settings.useNumericGenres = false;
  const file = File.createFromPath(copy, `taglib/${format}`);
  try {
    // taglib adds ID3v1 and ID3v2 to every MP3 that lacks them; one with no tag at all gets ID3v2 alone
    if (format === 'mp3') {
      const onDisk = file.tagTypesOnDisk;
      let keep = onDisk || TagTypes.Id3v2;
      // ID3v1 lacks album artist and disc number, and only stores predefined genres.
      if (
        onDisk === TagTypes.Id3v1 &&
        (edit.albumArtist || edit.discNo || edit.genre)
      )
        keep |= TagTypes.Id3v2;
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

const inUse = (error: unknown) =>
  ['EBUSY', 'EPERM', 'EACCES'].includes(
    (error as NodeJS.ErrnoException).code ?? '',
  );

/** A player that has the file open blocks the rename on Windows, so it gets a few tries. */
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
export async function writeTags(path: string, edit: FileTagEdit) {
  const tmp = join(dirname(path), unscannedTempName());
  const name = basename(path);
  try {
    const want = expected(await parseFile(path), edit, name);
    await copyFile(path, tmp);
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

/** The renderer's editTags arguments; throws the message the renderer shows when they do not read. */
export const parseTagEdit = (ids: unknown, edit: unknown) =>
  parseOrThrow(tagEditRequest, [ids, edit]);
