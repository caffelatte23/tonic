import { join } from 'node:path';

import {
  formatOf,
  toTrackTags,
  type ReadFile,
  type ScannedFile,
} from '@tonic/core';
import { parseFile } from 'music-metadata';

/**
 * Reads tags and duration only. For FLAC that is the metadata blocks at the head of the file, so
 * registering a song costs a few KB of reading even on a slow drive. Null for a file that cannot be parsed
 * and for an .mp4 with video.
 */
export async function readTags(
  root: string,
  file: ScannedFile,
): Promise<ReadFile | null> {
  const format = formatOf(file.relPath);
  if (!format) return null;
  try {
    const path = join(root, file.relPath);
    let meta = await parseFile(path, { skipCovers: true });
    if (meta.format.hasVideo && path.toLowerCase().endsWith('.mp4'))
      return null;
    // Opus, and VBR MP3 without a header, only tell their length when read to the end
    if (meta.format.duration === undefined)
      meta = await parseFile(path, { skipCovers: true, duration: true });
    return {
      ...file,
      format,
      tags: toTrackTags(meta, file.relPath),
      hash: null,
    };
  } catch (error) {
    console.warn(`[library] cannot read ${file.relPath}:`, error);
    return null;
  }
}
