import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';

import { isCoverId, type CoverArt, type CoverId } from '@tonic/core';
import { WebContentsView } from 'electron';

import type { EncodedCover } from '../../preload/cover-image.ts';

/** A private, non-visible renderer keeps nativeImage off both UI threads. */
function coverEncoder() {
  let view: WebContentsView | undefined;
  let loaded: Promise<void> | undefined;
  const close = () => {
    const contents = view?.webContents;
    view = undefined;
    loaded = undefined;
    contents?.close();
  };

  return {
    close,
    async encode(data: Uint8Array): Promise<EncodedCover | null> {
      if (!view) {
        view = new WebContentsView({
          webPreferences: {
            preload: join(import.meta.dirname, 'cover-image.cjs'),
            // NativeImage's Buffer methods need Node in the isolated preload.
            sandbox: false,
            contextIsolation: true,
            nodeIntegration: false,
          },
        });
        const contents = view.webContents;
        contents.on('will-navigate', (event) => event.preventDefault());
        contents.setWindowOpenHandler(() => ({ action: 'deny' }));
        contents.once('render-process-gone', () => {
          if (view?.webContents === contents) close();
        });
        loaded = contents.loadURL(
          'data:text/html,' +
            encodeURIComponent(
              `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'">`,
            ),
        );
      }
      const contents = view.webContents;
      try {
        await loaded;
        return await new Promise<EncodedCover | null>((resolve) => {
          const ipc = contents.ipc;
          const finish = (cover: EncodedCover | null) => {
            clearTimeout(timer);
            ipc.off('cover:encoded', receive);
            contents.off('destroyed', destroyed);
            resolve(cover);
          };
          const receive = (_event: unknown, cover: EncodedCover | null) =>
            finish(cover);
          const destroyed = () => finish(null);
          const timer = setTimeout(() => {
            finish(null);
            close();
          }, 15_000);
          ipc.once('cover:encoded', receive);
          contents.once('destroyed', destroyed);
          try {
            contents.send('cover:encode', Uint8Array.from(data));
          } catch {
            finish(null);
          }
        });
      } catch {
        close();
        return null;
      }
    },
  };
}

export function openCovers(root: string) {
  const saved = new Map<string, CoverArt>();
  const encoder = coverEncoder();

  return {
    close: encoder.close,
    smallPath: (id: CoverId) => join(root, id, '480.jpg'),
    async remember(data: Uint8Array): Promise<CoverArt | null> {
      const id = createHash('sha256').update(data).digest('hex');
      if (!isCoverId(id)) return null;
      const known = saved.get(id);
      if (known) return known;
      const directory = join(root, id);
      let tmp: string | undefined;
      try {
        let color = await readFile(join(directory, 'color'), 'utf8').catch(
          () => null,
        );
        if (color === null) {
          const encoded = await encoder.encode(data);
          if (!encoded) return null;
          color = encoded.color;
          await mkdir(root, { recursive: true });
          tmp = await mkdtemp(join(root, '.cover-'));
          await writeFile(join(tmp, '480.jpg'), encoded.small);
          await writeFile(join(tmp, '1080.jpg'), encoded.large);
          await writeFile(join(tmp, 'color'), color);
          await rename(tmp, directory);
        }
        const cover = { id, color };
        saved.set(id, cover);
        return cover;
      } catch {
        return null;
      } finally {
        if (tmp)
          await rm(tmp, { recursive: true, force: true }).catch(() => {});
      }
    },

    async serve({ method, url }: Request): Promise<Response> {
      const match = /^tonic-cover:([a-f0-9]{64})\/(480|1080)$/.exec(url);
      if (method !== 'GET' || !match || match[0] !== url)
        return new Response(null, { status: 404 });
      const [, id, size] = match;
      if (!id || !size) return new Response(null, { status: 404 });
      try {
        const jpeg = await readFile(join(root, id, `${size}.jpg`));
        return new Response(jpeg, {
          headers: {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  };
}
