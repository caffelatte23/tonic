import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parsePairingOffer,
  parsePairResponse,
  parseTrackList,
} from '@tonic/core/sync';
import { _electron } from 'playwright-core';
import { expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { writeTags } from '../src/main/library/write.ts';
import { importWelcomeFolder } from './welcome.ts';

test('embedded covers are shared, and broken or missing pictures use album artwork', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-covers-'));
  const packagedApp = process.env.TONIC_E2E_EXECUTABLE;
  const executablePath =
    packagedApp ?? (createRequire(import.meta.url)('electron') as string);
  const appDir = join(import.meta.dirname, '..');
  const music = join(work, 'music');
  const app = await _electron.launch({
    executablePath,
    args: packagedApp ? [] : [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: join(work, 'profile'),
      TONIC_MPV_AO: 'null',
    },
  });

  try {
    const files = await makeFixtureLibrary(music, {
      count: 4,
      seconds: 3,
      from: 3,
    });
    const [first, second, broken] = files.toSorted();
    if (!first || !second || !broken) throw new Error('Missing test songs');
    const jpeg = new Uint8Array(
      await app.evaluate(({ nativeImage }) => [
        ...nativeImage
          .createFromBitmap(Buffer.alloc(600 * 400 * 4, 255), {
            width: 600,
            height: 400,
          })
          .toJPEG(85),
      ]),
    );
    const id = createHash('sha256').update(jpeg).digest('hex');
    const cover = { mime: 'image/jpeg', data: jpeg } as const;
    await writeTags(first, { cover });
    await writeTags(second, { cover });
    await writeTags(broken, {
      cover: { ...cover, data: Uint8Array.of(0xff, 0xd8, 0xff, 0xd9) },
    });
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [path],
      });
    }, music);

    const page = await app.firstWindow();
    await importWelcomeFolder(page);
    await page.getByText('4 曲', { exact: true }).waitFor();
    const { tracks } = await page.evaluate(() => window.tonic.library());
    const ordered = tracks.toSorted(
      (a, b) => (a.trackNo ?? 0) - (b.trackNo ?? 0),
    );
    expect(ordered.map((track) => track.cover?.id ?? null)).toEqual([
      id,
      id,
      null,
      null,
    ]);
    expect(ordered[0]?.cover?.color).toBe('#ffffff');

    const { url } = await page.evaluate(
      async (tracks) => {
        await window.tonic.setSyncSelection({
          albums: [],
          playlists: [],
          tracks,
        });
        return window.tonic.pairingQr();
      },
      ordered.map((track) => track.id),
    );
    const offer = parsePairingOffer(url);
    if (!offer) throw new Error('invalid pairing offer');
    const base = `http://127.0.0.1:${offer.port}/v1`;
    const pair = await fetch(`${base}/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: offer.code, deviceName: 'cover e2e' }),
    });
    const paired = parsePairResponse(await pair.json());
    if (!paired) throw new Error('pairing failed');
    const headers = { authorization: `Bearer ${paired.token}` };
    const snapshot = parseTrackList(
      await (await fetch(`${base}/tracks`, { headers })).json(),
    );
    expect(snapshot?.tracks).toHaveLength(4);
    expect(
      snapshot?.tracks.filter((track) => track.cover?.id === id),
    ).toHaveLength(2);
    const response = await fetch(`${base}/covers/${id}`, { headers });
    expect(response.status).toBe(200);
    const downloaded = Buffer.from(await response.arrayBuffer());
    expect(response.headers.get('content-length')).toBe(
      String(downloaded.length),
    );
    expect(downloaded).toEqual(
      readFileSync(join(work, 'profile', 'covers', id, '480.jpg')),
    );
    console.info(
      `[sync] received one ${downloaded.length}-byte JPEG for two tracks`,
    );

    await page.evaluate(
      (ids) => window.tonic.play(ids, 0),
      ordered.map((t) => t.id),
    );
    const player = page.getByRole('contentinfo', { name: '再生' });
    await player.getByText('FLAC 16/44.1', { exact: true }).waitFor();
    await player.locator('img').waitFor();
    await player.getByRole('button', { name: 'キュー' }).click();
    const queue = page.getByRole('list', { name: '再生順' });
    await queue.getByText('Song 7', { exact: true }).waitFor();
    await queue.locator('img').first().waitFor();
    expect(await queue.locator('img').count()).toBe(2);
    const generated = await queue.locator('li').evaluateAll((items) =>
      items.slice(2).map((item) => {
        const art = item.querySelector('[aria-hidden=true] span[style]');
        return art instanceof HTMLElement ? art.outerHTML : null;
      }),
    );
    expect(generated[0]).toBeTruthy();
    expect(generated[0]).toBe(generated[1]);

    const widths = await page.evaluate(async (coverId) => {
      const root = `tonic-cover:${coverId}`;
      const sources = [
        `${root}/480`,
        `${root}/1080`,
        'tonic-cover:../../settings.json',
        `${root}/x/../480`,
        `${root}/720`,
        `tonic-cover:${'0'.repeat(64)}/480`,
      ];
      return Promise.all(
        sources.map(
          (src) =>
            new Promise<number>((resolve) => {
              const image = new Image();
              image.onload = () => resolve(image.naturalWidth);
              image.onerror = () => resolve(0);
              image.src = src;
            }),
        ),
      );
    }, id);
    expect(widths).toEqual([480, 600, 0, 0, 0, 0]);
  } finally {
    await app.close();
    rmSync(work, { recursive: true, force: true });
  }
});
