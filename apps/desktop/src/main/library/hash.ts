import { Worker } from 'node:worker_threads';

import type { ContentHash } from '@tonic/core';

/** The size and mtime are what the file had while it was read, before and after. */
export type Hashed = { hash: ContentHash; size: number; mtimeMs: number };

// Runs in the worker. It is sent as source text, so it imports nothing; that lets the same code run
// from the TypeScript sources under vitest and from the bundled main without a second entry point.
function hashWorker() {
  const { createHash } = process.getBuiltinModule('node:crypto');
  const { createReadStream } = process.getBuiltinModule('node:fs');
  const { stat } = process.getBuiltinModule('node:fs/promises');
  const { parentPort } = process.getBuiltinModule('node:worker_threads');
  if (!parentPort) return;
  const port = parentPort;
  port.on('message', async (path: string) => {
    try {
      const before = await stat(path);
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(path, {
        highWaterMark: 1 << 20,
      }))
        hash.update(chunk as Buffer);
      const after = await stat(path);
      // written to while being read: the hash matches no version of the file
      const steady =
        before.size === after.size && before.mtimeMs === after.mtimeMs;
      port.postMessage(
        steady
          ? {
              hash: hash.digest('hex'),
              size: after.size,
              mtimeMs: after.mtimeMs,
            }
          : null,
      );
    } catch {
      port.postMessage(null);
    }
  });
}

/**
 * One worker hashes one file at a time (sha256, streamed): a hard disk read in parallel only adds seeks,
 * and the hash itself is faster than the disk. Null when the file cannot be read or changed meanwhile.
 */
export function createHasher() {
  const worker = new Worker(`(${hashWorker.toString()})()`, { eval: true });
  let tail: Promise<unknown> = Promise.resolve();
  return {
    hash(path: string): Promise<Hashed | null> {
      const result = tail.then(
        () =>
          new Promise<Hashed | null>((resolve) => {
            worker.once('message', resolve);
            worker.postMessage(path);
          }),
      );
      tail = result;
      return result;
    },
    close: () => worker.terminate(),
  };
}
