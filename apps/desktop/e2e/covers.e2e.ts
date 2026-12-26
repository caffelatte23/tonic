import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parsePairingOffer,
  parsePairResponse,
  parseTrackList,
} from '@tonic/core/sync';
import { parseFile } from 'music-metadata';
import { _electron } from 'playwright-core';
import { expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { writeTags } from '../src/main/library/write.ts';
import { expectViewportSize } from './viewport.ts';
import { importWelcomeFolder } from './welcome.ts';

// the phone asks with the songs it holds, so the PC can list the ones it keeps for it
const snapshotOf = (base: string, headers: Record<string, string>) =>
  fetch(`${base}/tracks`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ heldTrackIds: [] }),
  });

test('embedded covers are shared, and dropping a replacement updates the library and phone', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-covers-'));
  const packagedApp = process.env.TONIC_E2E_EXECUTABLE;
  const executablePath =
    packagedApp ?? (createRequire(import.meta.url)('electron') as string);
  const appDir = join(import.meta.dirname, '..');
  const music = join(work, 'music');
  const app = await _electron.launch({
    executablePath,
    args: ['--force-device-scale-factor=1', ...(packagedApp ? [] : [appDir])],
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
    page.setDefaultTimeout(5_000);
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
      await (await snapshotOf(base, headers)).json(),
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

    const browserWindow = await app.browserWindow(page);
    await browserWindow.evaluate((win) => win.setContentSize(1440, 900));
    const png = Buffer.from(
      await app.evaluate(({ nativeImage }) => [
        ...nativeImage
          .createFromBitmap(Buffer.from([235, 151, 20, 255]), {
            width: 1,
            height: 1,
          })
          .toPNG(),
      ]),
    );
    const replacement = join(work, 'replacement.png');
    writeFileSync(replacement, png);
    const oldFile = readFileSync(first);
    const track = ordered[0]!;
    const cell = page.getByRole('cell', { name: track.title, exact: true });
    await page.getByRole('checkbox', { name: `${track.title}を選択` }).click();
    const edit = page.getByRole('button', { name: 'タグを編集' });
    await edit.click();
    const editor = page.getByRole('form', { name: 'タグを編集' });
    const dropTarget = editor.getByTestId('tag-cover-drop');
    const cdp = await page.context().newCDPSession(page);
    const drag = async (
      type: 'dragEnter' | 'dragOver' | 'drop',
      files: string[],
      overCover = true,
    ) => {
      const box = (await dropTarget.boundingBox())!;
      await cdp.send('Input.dispatchDragEvent', {
        type,
        x: overCover ? box.x + box.width / 2 : 5,
        y: overCover ? box.y + box.height / 2 : 5,
        data: { items: [], files, dragOperationsMask: 1 },
      });
    };
    const beginDrag = async (files: string[]) => {
      await drag('dragEnter', files);
      await drag('dragOver', files);
    };
    const hint = dropTarget.getByText('画像をドロップ');
    const alert = editor.getByRole('alert');
    const save = editor.getByRole('button', { name: '保存', exact: true });
    const preview = editor.getByRole('img', { name: '新しいジャケット' });
    for (const files of [[first], [replacement, first], [music]]) {
      await beginDrag(files);
      await hint.waitFor();
      await drag('drop', files);
      await hint.waitFor({ state: 'hidden' });
      expect(await alert.textContent()).toBe(
        'ジャケットは JPEG か PNG の画像にしてください',
      );
      expect(await save.isDisabled()).toBe(true);
      expect(await preview.count()).toBe(0);
      await editor.getByRole('button', { name: 'キャンセル' }).click();
      await editor.waitFor({ state: 'hidden' });
      await edit.click();
    }

    await beginDrag([replacement]);
    await hint.waitFor();
    const screenshotDir = process.env.SCREENSHOT_DIR;
    await expectViewportSize(page, 1440, 900);
    if (screenshotDir)
      await page.screenshot({
        path: join(screenshotDir, 'd-08c-drag-over-1440x900.png'),
        scale: 'css',
      });
    await drag('dragOver', [replacement], false);
    await hint.waitFor({ state: 'hidden' });
    await drag('dragOver', [replacement]);
    await drag('drop', [replacement]);
    await expect
      .poll(() => preview.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBe(1);
    await alert.waitFor({ state: 'hidden' });
    expect(readFileSync(first)).toEqual(oldFile);
    await save.click();
    await editor.waitFor({ state: 'hidden' });
    const embedded = (await parseFile(first)).common.picture;
    expect(embedded).toHaveLength(1);
    expect(embedded?.[0]?.format).toBe('image/png');
    expect(Buffer.from(embedded![0]!.data)).toEqual(png);
    const newId = createHash('sha256').update(png).digest('hex');
    const libraryCover = cell.locator(`img[src="tonic-cover:${newId}/480"]`);
    await expect
      .poll(() =>
        libraryCover.evaluate((img: HTMLImageElement) => img.naturalWidth),
      )
      .toBe(1);
    const synced = parseTrackList(
      await (await snapshotOf(base, headers)).json(),
    );
    expect(synced?.tracks.find(({ id }) => id === track.id)?.cover?.id).toBe(
      newId,
    );
    const newCover = await fetch(`${base}/covers/${newId}`, { headers });
    expect(newCover.status).toBe(200);
    expect(Buffer.from(await newCover.arrayBuffer())).toEqual(
      readFileSync(join(work, 'profile', 'covers', newId, '480.jpg')),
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
