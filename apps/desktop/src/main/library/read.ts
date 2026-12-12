import { join } from 'node:path';

import {
  formatOf,
  toTrackTags,
  type CoverArt,
  type ReadFile,
  type ScannedFile,
} from '@tonic/core';
import { parseFile } from 'music-metadata';

export async function readLookupTags(path: string) {
  const { common } = await parseFile(path);
  return {
    taggedTitle: common.title?.trim() || null,
    hasCover: Boolean(
      common.picture?.some(
        ({ type }) =>
          type === 'Cover (front)' || type === undefined || type === 'Other',
      ),
    ),
  };
}

/**
 * Reads metadata, with artwork when a cache is available. Null for an unreadable song or an MP4 with video.
 */
export async function readTags(
  root: string,
  file: ScannedFile,
  rememberCover?: (data: Uint8Array) => Promise<CoverArt | null>,
): Promise<ReadFile | null> {
  const format = formatOf(file.relPath);
  if (!format) return null;
  try {
    const path = join(root, file.relPath);
    const meta = await parseFile(path, { skipCovers: !rememberCover }).catch(
      (error: unknown) => {
        if (!rememberCover) throw error;
        return parseFile(path, { skipCovers: true });
      },
    );
    if (meta.format.hasVideo && path.toLowerCase().endsWith('.mp4'))
      return null;
    // Opus, and VBR MP3 without a header, only tell their length when read to the end
    const audio =
      meta.format.duration === undefined
        ? (await parseFile(path, { skipCovers: true, duration: true })).format
        : meta.format;
    const pictures = meta.common.picture;
    const front =
      pictures?.find(({ type }) => type === 'Cover (front)') ??
      pictures?.find(({ type }) => type === undefined || type === 'Other');
    return {
      ...file,
      format,
      tags: toTrackTags({ common: meta.common, format: audio }, file.relPath),
      cover: front && rememberCover ? await rememberCover(front.data) : null,
      hash: null,
    };
  } catch (error) {
    console.warn(`[library] cannot read ${file.relPath}:`, error);
    return null;
  }
}
