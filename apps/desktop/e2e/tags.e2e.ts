import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
// a PNG named .jpg, and a GIF: the bytes decide, not the name
const cover = join(work, 'cover.jpg');
const gif = join(work, 'animated.jpg');
const screenshotDir = process.env.SCREENSHOT_DIR;
// songs 1-10 are one album; 11 to 13 are another, and 13 is long enough to edit while it plays
const edited = Array.from({ length: 10 }, (_, i) => i);

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 3 });
  await makeFixtureLibrary(music, { count: 1, seconds: 60, from: 12 });
  // a cover the size of a real one, not a few bytes
  execFileSync(ffmpeg as unknown as string, [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1000x1000'],
    ...['-frames:v', '1', '-c:v', 'png', cover],
  ]);
  writeFileSync(gif, 'GIF89a');
}, 120_000);

afterAll(async () => {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
});

test('ten songs get a new album and cover at once, still play to the end, and a paused or ended song can be edited but a playing one is left alone', async () => {
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: join(work, 'profile'),
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  // both pickers are native: the folder one gets the music, the image one the GIF first, then the cover
  await app.evaluate(
    ({ dialog }, paths) => {
      const images = [paths.gif];
      dialog.showOpenDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.OpenDialogOptions;
        const folder = options.properties?.includes('openDirectory');
        return {
          canceled: false,
          filePaths: [folder ? paths.music : (images.shift() ?? paths.cover)],
        };
      };
    },
    { music, cover, gif },
  );
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => page.locator('tbody tr').count()).toBe(13);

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
    if (run === 1) {
      await dialog.getByRole('button', { name: '画像を選ぶ…' }).click();
      await dialog
        .getByText('ジャケットは JPEG か PNG の画像にしてください')
        .waitFor();
    }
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
    expect(meta.common.picture![0]!.format).toBe('image/png');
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

  const playButton = () => page.getByRole('button', { name: '再生' }).count();
  const pauseButton = () =>
    page.getByRole('button', { name: '一時停止' }).count();
  const elapsedMs = async () => {
    const [m = 0, s = 0] = (await page.getByTestId('elapsed').textContent())!
      .split(':')
      .map(Number);
    return (m * 60 + s) * 1000;
  };
  const saveArtist = async (song: string, artist: string) => {
    await page.getByRole('cell', { name: song, exact: true }).click();
    await page.getByRole('button', { name: 'タグを編集' }).click();
    await dialog.getByLabel('アーティスト').fill(artist);
    await dialog.getByRole('button', { name: '保存' }).click();
  };

  // stopped at its end, the last song is let go for the write, stays in the bar, and plays again
  const last = join(music, fixtureTrack(9).relPath);
  await saveArtist('Song 10', 'After The End');
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  expect((await parseFile(last)).common.artist).toBe('After The End');
  expect(await bar.getByText('Song 10').count()).toBe(1);
  await page.getByRole('button', { name: '再生' }).click();
  await expect.poll(pauseButton).toBe(1);
  expect(await bar.getByText('Song 10').count()).toBe(1);

  // a song that is playing stays open: the write fails, the file stays as it was, and it plays on
  await page
    .getByRole('navigation')
    .getByRole('button', { name: '曲', exact: true })
    .click();
  const long = join(music, fixtureTrack(12).relPath);
  const before = readFileSync(long);
  await page.getByRole('cell', { name: 'Song 13', exact: true }).dblclick();
  await expect.poll(elapsedMs, { timeout: 5000 }).toBeGreaterThan(0);
  await saveArtist('Song 13', 'Never Written');
  await expect
    .poll(() => dialog.getByRole('alert').textContent(), { timeout: 5000 })
    .toMatch(/Song 13：.*使用中/);
  console.log(
    `[e2e] playing file: ${await dialog.getByRole('alert').textContent()}`,
  );
  expect(readFileSync(long).equals(before)).toBe(true);
  expect(await pauseButton()).toBe(1);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // paused, it is let go for the write and plays on from where it was
  await page.getByRole('button', { name: '一時停止' }).click();
  await expect.poll(playButton).toBe(1);
  const at = await elapsedMs();
  await saveArtist('Song 13', 'Paused Edit');
  await dialog.waitFor({ state: 'hidden', timeout: 5000 });
  expect((await parseFile(long)).common.artist).toBe('Paused Edit');
  expect(await bar.getByText('Song 13').count()).toBe(1);
  expect(await elapsedMs()).toBeGreaterThanOrEqual(at);
  await page.getByRole('button', { name: '再生' }).click();
  await expect.poll(elapsedMs, { timeout: 5000 }).toBeGreaterThan(at);
  expect(await bar.getByText('Song 13').count()).toBe(1);

  // saved the moment it is paused, before mpv has reported the pause, it is let go just the same
  const failed = await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    const id = tracks.find((track) => track.title === 'Song 13')!.id;
    void window.tonic.toggle();
    return window.tonic.editTags([id], { artist: 'Right After Pause' });
  });
  expect(failed).toEqual([]);
  expect((await parseFile(long)).common.artist).toBe('Right After Pause');
}, 150_000);
