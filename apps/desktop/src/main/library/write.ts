import { copyFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { formatOf, parseOrThrow } from '@tonic/core';
import {
  tagEditRequest,
  writeAndVerifyTags,
  type FileTagEdit,
} from '@tonic/core/tag-write';
import { parseFile } from 'music-metadata';

import { unscannedTempName } from './scan.ts';

export type { FileTagEdit } from '@tonic/core/tag-write';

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
    const format = formatOf(path);
    if (!format) throw new Error('対応していないファイル形式です');
    const { LocalFileAbstraction } = await import('node-taglib-sharp');
    await copyFile(path, tmp);
    await writeAndVerifyTags(
      new LocalFileAbstraction(tmp),
      format,
      name,
      edit,
      () => parseFile(tmp),
    );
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
