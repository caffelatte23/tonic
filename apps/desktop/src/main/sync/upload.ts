import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { constants } from 'node:fs';
import { copyFile, link, lstat, mkdir, open, rm } from 'node:fs/promises';
import { join, parse } from 'node:path';
import { pipeline } from 'node:stream/promises';

import type { UploadInfo } from '@tonic/core/sync';

function safe(value: string) {
  const name =
    value
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
      .trim()
      .slice(0, 120)
      .replace(/[ .]+$/u, '') || '_';
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/iu.test(name)
    ? '_' + name
    : name;
}
async function digest(path: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}
export async function receiveSong(
  root: string,
  info: UploadInfo,
  body: ReadableStream<Uint8Array>,
) {
  let dir = root;
  for (const part of [
    'スマホから',
    info.albumArtist?.trim() || info.artist || '不明なアーティスト',
    info.album || '不明なアルバム',
  ]) {
    dir = join(dir, safe(part));
    await mkdir(dir).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    if (!(await lstat(dir)).isDirectory())
      throw new Error('Invalid music folder');
  }
  const tmp = join(dir, randomUUID() + '.part');
  const handle = await open(tmp, 'wx');
  const file = handle.createWriteStream();
  try {
    await pipeline(body, file);
    if (
      !file.bytesWritten ||
      (info.size === null && !info.sha256) ||
      (info.sha256 && (await digest(tmp)) !== info.sha256) ||
      (info.size !== null && file.bytesWritten !== info.size)
    )
      return false;
    const { name, ext } = parse(
      info.fileName.replaceAll('\\', '_').replaceAll('/', '_'),
    );
    let hash: string | undefined = info.sha256;
    for (let n = 1; ; n++) {
      const dest = join(
        dir,
        safe(name) + (n === 1 ? '' : ' (' + n + ')') + ext,
      );
      // Publish atomically without replacing a file created by another writer.
      try {
        await link(tmp, dest);
        return dest;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (
          code !== 'EEXIST' &&
          code !== 'EPERM' &&
          code !== 'ENOTSUP' &&
          code !== 'EXDEV'
        )
          throw error;
        // exFAT and FAT drives have no hard links: an exclusive copy still never replaces a file.
        if (code !== 'EEXIST')
          try {
            await copyFile(tmp, dest, constants.COPYFILE_EXCL);
            return dest;
          } catch (copyError) {
            if ((copyError as NodeJS.ErrnoException).code !== 'EEXIST') {
              await rm(dest, { force: true });
              throw copyError;
            }
          }
      }
      const existing = await lstat(dest);
      if (existing.isFile() && existing.size === file.bytesWritten) {
        hash ??= await digest(tmp);
        if (hash === (await digest(dest))) return dest;
      }
    }
  } finally {
    await handle.close();
    await rm(tmp, { force: true });
  }
}
