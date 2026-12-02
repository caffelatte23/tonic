import { randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { formatOf, type ScannedFile } from '@tonic/core';

export type Walk = {
  files: ScannedFile[];
  /** Folders and files that exist but could not be read: their songs must be kept, not removed. */
  skipped: string[];
};

const gone = (error: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '');

/** True when `relPath` is one of `dirs` or inside one. `''` is the whole root. */
export const isUnder = (relPath: string, dirs: string[]) =>
  dirs.some(
    (dir) => dir === '' || relPath === dir || relPath.startsWith(`${dir}/`),
  );

export const unscannedTempName = () => `.tonic-${randomUUID()}.tmp`;

/**
 * Walks `dirs` (relative to `root`, `/`-separated, `''` for the root itself) and returns every supported file.
 * A folder that no longer exists is empty. Names starting with `.` are skipped: half-written temp files
 * and macOS `._` sidecars are not songs.
 */
export async function walk(root: string, dirs: string[]): Promise<Walk> {
  const files: ScannedFile[] = [];
  const skipped: string[] = [];

  async function visit(dir: string) {
    let entries;
    try {
      entries = await readdir(join(root, dir), { withFileTypes: true });
    } catch (error) {
      if (!gone(error)) skipped.push(dir);
      return;
    }
    await Promise.all(
      entries.map(async (entry) => {
        if (entry.name.startsWith('.')) return;
        const relPath = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.isDirectory()) return visit(relPath);
        if (!entry.isFile() || !formatOf(entry.name)) return;
        try {
          const { size, mtimeMs } = await stat(join(root, relPath));
          files.push({ relPath, size, mtimeMs });
        } catch (error) {
          if (!gone(error)) skipped.push(relPath);
        }
      }),
    );
  }

  // a folder inside another one in the list would be walked twice
  const outermost = dirs.filter(
    (dir, i) =>
      dirs.indexOf(dir) === i &&
      !dirs.some((other) => other !== dir && isUnder(dir, [other])),
  );
  await Promise.all(outermost.map(visit));
  return { files, skipped };
}
