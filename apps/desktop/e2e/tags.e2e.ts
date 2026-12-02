import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ffmpeg from 'ffmpeg-static';
import { parseFile } from 'music-metadata';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../scripts/make-fixture-library.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-tags-'));
const music = join(work, 'music');
const cover = join(work, 'cover.jpg');
const screenshotDir = process.env.SCREENSHOT_DIR;
// songs 1-10 are one album; 11 and 12 are another
const edited = Array.from({ length: 10 }, (_, i) => i);

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 3 });
  // a cover the size of a real one, not a few bytes
  execFileSync(ffmpeg as unknown as string, [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1000x1000'],
    ...['-frames:v', '1', '-q:v', '3', cover],
  ]);
}, 120_000);

afterAll(async () => {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
});

test('ten songs get a new album and cover at once, still play to the end, and a song mpv holds is left alone', async () => {
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: join(work, 'profile'),
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  // both pickers are native: the folder one gets the music, the image one the cover
  await app.evaluate(
    ({ dialog }, paths) => {
      dialog.showOpenDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.OpenDialogOptions;
        const folder = options.properties?.includes('openDirectory');
        return {
          canceled: false,
          filePaths: [folder ? paths.music : paths.cover],
        };
      };
    },
    { music, cover },
  );
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => page.locator('tbody tr').count()).toBe(12);

  // the 曲 view: Ctrl+click picks the ten songs of the album, wherever they sort
  for (const i of edited)
    await page
      .getByRole('cell', { name: `Song ${i + 1}`, exact: true })
      .click({ modifiers: ['Control'] });
  await expect(page.getByText('10 曲を選択中').count()).resolves.toBe(1);

  const dialog = page.getByRole('dialog', { name: 'タグを編集' });
  await page.getByRole('button', { name: 'タグを編集' }).click();
  expect(await dialog.getByLabel('アルバム').inputValue()).toBe('Album 1');
  expect(await dialog.getByLabel('タイトル').isDisabled()).toBe(true);
  expect(await dialog.getByLabel('タイトル').getAttribute('placeholder')).toBe(
    '複数の値',
  );
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  const runs: number[] = [];
  let album = '';
  for (let run = 1; run <= 5; run++) {
    album = `E2E Album ${run}`;
    await page.getByRole('button', { name: 'タグを編集' }).click();
    await dialog.getByLabel('アルバム').fill(album);
    await dialog.getByRole('button', { name: '画像を選ぶ…' }).click();
    await dialog.getByRole('img', { name: '新しいジャケット' }).waitFor();
    if (run === 1 && screenshotDir)
      await page.screenshot({ path: join(screenshotDir, 'pr07-dialog.png') });
    const started = performance.now();
    await dialog.getByRole('button', { name: '保存' }).click();
    await expect
      .poll(
        () => page.getByRole('cell', { name: album, exact: true }).count(),
        { interval: 20, timeout: 5000 },
      )
      .toBe(10);
    runs.push(performance.now() - started);
    await dialog.waitFor({ state: 'hidden' });
  }
  const median = runs.toSorted((a, b) => a - b)[2]!;
  console.log(
    `[perf] 10-song album + cover save to list updated: ${runs.map((ms) => ms.toFixed(0)).join(', ')} ms; median ${median.toFixed(0)} ms`,
  );
  expect(median).toBeLessThan(5000);

  const image = readFileSync(cover);
  for (const i of edited) {
    const meta = await parseFile(join(music, fixtureTrack(i).relPath));
    expect(meta.common.album).toBe(album);
    expect(meta.common.title).toBe(`Song ${i + 1}`);
    expect(meta.common.picture).toHaveLength(1);
    expect(Buffer.from(meta.common.picture![0]!.data).equals(image)).toBe(true);
  }

  // the album view plays the ten in order; the last one must reach its end
  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'アルバム', exact: true })
    .click();
  await page.getByRole('button', { name: new RegExp(album) }).click();
  await page.getByRole('cell', { name: 'Song 1', exact: true }).dblclick();
  const bar = page.getByRole('contentinfo', { name: '再生' });
  await expect
    .poll(() => bar.getByText('Song 10').count(), { timeout: 40_000 })
    .toBe(1);
  await expect
    .poll(() => page.getByRole('button', { name: '再生' }).count(), {
      timeout: 6000,
    })
    .toBe(1);
  expect(await bar.getByRole('alert').count()).toBe(0);

  // mpv keeps the song it stopped at open: replacing it fails, and the file stays as it was
  const held = join(music, fixtureTrack(9).relPath);
  const before = readFileSync(held);
  await page.getByRole('cell', { name: 'Song 10', exact: true }).click();
  await page.getByRole('button', { name: 'タグを編集' }).click();
  await dialog.getByLabel('アルバム').fill('Never Written');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect
    .poll(() => dialog.getByRole('alert').textContent(), { timeout: 5000 })
    .toMatch(/Song 10：.*使用中/);
  console.log(
    `[e2e] held file: ${await dialog.getByRole('alert').textContent()}`,
  );
  expect(readFileSync(held).equals(before)).toBe(true);
}, 120_000);
