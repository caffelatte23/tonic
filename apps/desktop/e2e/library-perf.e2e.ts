// Perf run on a generated library; skipped unless TONIC_PERF_LIBRARY names one:
//   node scripts/make-fixture-library.ts <dir> 1000 200
//   TONIC_PERF_LIBRARY=<dir> pnpm exec vitest run -c vitest.e2e.config.ts e2e/library-perf.e2e.ts
import { createHash } from 'node:crypto';
import { createReadStream, mkdtempSync, rmSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import Database from 'better-sqlite3';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, expect, test } from 'vitest';

import { openLibrary } from '../src/main/library/library.ts';
import { readTags } from '../src/main/library/read.ts';
import { walk } from '../src/main/library/scan.ts';
import { importWelcomeFolder } from './welcome.ts';

const library = process.env.TONIC_PERF_LIBRARY ?? '';
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const userData = mkdtempSync(join(tmpdir(), 'tonic-perf-'));
let app: ElectronApplication | undefined;

afterAll(async () => {
  await app?.close();
  rmSync(userData, { recursive: true, force: true });
});

const ms = (since: number) => Math.round(performance.now() - since);

test.skipIf(!library)(
  'registration bytes and time per track (in-process, same read.ts)',
  async () => {
    const started = performance.now();
    const { files } = await walk(library, ['']);
    const walkMs = ms(started);
    // count what music-metadata reads, by wrapping the FileHandle it reads through
    const handle = await open(join(library, files[0]!.relPath));
    const proto = Object.getPrototypeOf(handle) as {
      read: (...args: unknown[]) => Promise<{ bytesRead: number }>;
    };
    await handle.close();
    const original = proto.read;
    let bytes = 0;
    let reads = 0;
    // 64 KiB windows touched per file: a proxy for the seeks a hard disk would make
    let windows = new Set<number>();
    let windowCount = 0;
    let farthest = 0;
    proto.read = async function (this: unknown, ...args: unknown[]) {
      const result = await original.apply(this, args);
      bytes += result.bytesRead;
      reads += 1;
      const position = args[3];
      if (typeof position === 'number') {
        windows.add(Math.floor(position / 65_536));
        farthest = Math.max(farthest, position + result.bytesRead);
      }
      return result;
    };
    const readStarted = performance.now();
    try {
      for (const file of files) {
        windows = new Set();
        await readTags(library, file);
        windowCount += windows.size;
        if (farthest > 1_048_576 && farthest < file.size - 1_048_576)
          console.log();
        farthest = 0;
      }
    } finally {
      proto.read = original;
    }
    const readMs = ms(readStarted);
    const size = files.reduce((sum, file) => sum + file.size, 0);
    console.log(
      `[perf] walk ${files.length} files: ${walkMs} ms; read tags: ${readMs} ms ` +
        `(${(readMs / files.length).toFixed(2)} ms/track), ${Math.round(bytes / files.length)} bytes ` +
        `in ${(reads / files.length).toFixed(1)} reads and ${(windowCount / files.length).toFixed(2)} 64 KiB windows per track, of ${(size / files.length / 1e6).toFixed(1)} MB/track`,
    );
    // registration reads the head (and the tail check), never the audio
    expect(bytes / files.length).toBeLessThan(1_048_576);
  },
  600_000,
);

test.skipIf(!library)(
  'add folder → listed, then hashed, with the UI responsive',
  async () => {
    const { files } = await walk(library, ['']);
    app = await _electron.launch({
      executablePath,
      args: [appDir],
      env: { ...process.env, TONIC_USER_DATA: userData },
    });
    const electronApp = app;
    await electronApp.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [dir],
      });
    }, library);
    const page = await electronApp.firstWindow();
    await page.getByRole('heading', { name: 'Tonic へようこそ' }).waitFor();
    // renderer heartbeat: the longest gap between animation frames
    await page.evaluate(() => {
      const w = window as unknown as { maxFrameGap: number };
      w.maxFrameGap = 0;
      let last = performance.now();
      const tick = (now: number) => {
        w.maxFrameGap = Math.max(w.maxFrameGap, now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    const started = performance.now();
    await importWelcomeFolder(page);
    // the list is virtual, so the song count is what says every file was listed
    await page
      .getByText(`${files.length} 曲`, { exact: true })
      .waitFor({ timeout: 120_000 });
    const listedMs = ms(started);

    const db = new Database(join(userData, 'library.db'), { readonly: true });
    const unhashed = () =>
      (
        db
          .prepare(
            'select count(*) as n from tracks where removedAt is null and hash is null',
          )
          .get() as { n: number }
      ).n;
    // main-process heartbeat: a round trip into its event loop, every 100 ms while hashing
    const mainLatency: number[] = [];
    const ipcLatency: number[] = [];
    const frameGapDuringScan = await page.evaluate(() => {
      const w = window as unknown as { maxFrameGap: number };
      const gap = w.maxFrameGap;
      w.maxFrameGap = 0;
      return gap;
    });
    while (unhashed() > 0) {
      const probe = performance.now();
      await electronApp.evaluate(() => 0);
      mainLatency.push(performance.now() - probe);
      const ipc = await page.evaluate(async () => {
        const t = performance.now();
        await window.tonic.library();
        return performance.now() - t;
      });
      ipcLatency.push(ipc);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const hashedMs = ms(started);
    const frameGapWhileHashing = await page.evaluate(
      () => (window as unknown as { maxFrameGap: number }).maxFrameGap,
    );
    // the hashes are real: recompute a sample here and compare
    const sample = db
      .prepare(
        'select relPath, hash from tracks where removedAt is null order by random() limit 10',
      )
      .all() as { relPath: string; hash: string }[];
    db.close();
    for (const { relPath, hash } of sample) {
      const digest = createHash('sha256');
      for await (const chunk of createReadStream(join(library, relPath)))
        digest.update(chunk as Buffer);
      expect(digest.digest('hex')).toBe(hash);
    }
    const p = (list: number[], q: number) =>
      Math.round(
        list.toSorted((a, b) => a - b)[Math.floor(q * (list.length - 1))] ?? 0,
      );
    const size = files.reduce((sum, file) => sum + file.size, 0);
    console.log(
      `[perf] ${files.length} files, ${(size / 1e9).toFixed(1)} GB: listed after ${listedMs} ms ` +
        `(${(listedMs / files.length).toFixed(1)} s per 1000), all hashed after ${hashedMs} ms ` +
        `(${(size / 1e6 / ((hashedMs - listedMs) / 1000)).toFixed(0)} MB/s after listing)`,
    );
    console.log(
      `[perf] longest frame gap: ${Math.round(frameGapDuringScan)} ms during the scan, ` +
        `${Math.round(frameGapWhileHashing)} ms while hashing; while hashing, main round trip ` +
        `p50 ${p(mainLatency, 0.5)} / max ${p(mainLatency, 1)} ms, library IPC p50 ${p(ipcLatency, 0.5)} / max ${p(ipcLatency, 1)} ms (${mainLatency.length} samples)`,
    );
    expect((listedMs / files.length) * 1000).toBeLessThan(30_000);
  },
  1_800_000,
);

test.skipIf(!library)(
  'removing the folder takes under a second (in-process, same library.ts)',
  async () => {
    const lib = openLibrary(join(userData, 'remove.db'), () => {});
    try {
      const folder = resolve(library);
      expect(await lib.addRoot(folder)).toBeNull();
      await lib.settled();
      const songs = lib.view().tracks.length;
      const started = performance.now();
      await lib.removeRoot(folder);
      const removeMs = ms(started);
      console.log(`[perf] remove a folder of ${songs} songs: ${removeMs} ms`);
      expect(lib.view().tracks).toEqual([]);
      expect(removeMs).toBeLessThan(1000);
    } finally {
      await lib.close();
    }
  },
  1_800_000,
);
