import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import ffmpeg from 'ffmpeg-static';
import { parseFile } from 'music-metadata';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../scripts/make-fixture-library.ts';
import { expectViewportSize } from './viewport.ts';
import { importWelcomeFolder } from './welcome.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-tags-'));
const music = join(work, 'music');
const pngNamedJpg = join(work, 'cover.jpg');
const gifNamedJpg = join(work, 'animated.jpg');
const screenshotDir = process.env.SCREENSHOT_DIR;
const firstAlbum = Array.from({ length: 10 }, (_, i) => i);
const longSong = 12;
const renumberLabel = 'トラック番号を、選んだ順に1から振り直す';
const run = promisify(execFile);
const newTags = {
  albumArtist: 'Fixture Ensemble',
  year: 2024,
  genre: 'Electronic',
  discNo: 2,
};

const audioMd5 = (path: string) =>
  execFileSync(
    ffmpeg as unknown as string,
    ['-v', 'error', '-i', path, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-'],
    { encoding: 'utf8' },
  ).trim();

const ffmpegMetadata = async (path: string) =>
  (
    await run(ffmpeg as unknown as string, [
      '-hide_banner',
      '-i',
      path,
      '-map',
      '0:a',
      '-c',
      'copy',
      '-f',
      'null',
      '-',
    ])
  ).stderr;

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 3 });
  await makeFixtureLibrary(music, { count: 1, seconds: 60, from: longSong });
  execFileSync(ffmpeg as unknown as string, [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1000x1000'],
    ...['-frames:v', '1', '-c:v', 'png', pngNamedJpg],
  ]);
  writeFileSync(gifNamedJpg, 'GIF89a');
}, 120_000);

afterAll(async () => {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
});

test('batch tag edits renumber in chip order, preserve audio, and respect playback', async () => {
  app = await _electron.launch({
    executablePath,
    args: ['--force-device-scale-factor=1', appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: join(work, 'profile'),
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  await app.evaluate(
    ({ dialog }, paths) => {
      const images = [paths.gifNamedJpg];
      dialog.showOpenDialog = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.OpenDialogOptions;
        const folder = options.properties?.includes('openDirectory');
        return {
          canceled: false,
          filePaths: [
            folder ? paths.music : (images.shift() ?? paths.pngNamedJpg),
          ],
        };
      };
    },
    { music, pngNamedJpg, gifNamedJpg },
  );
  const page = await app.firstWindow();
  await importWelcomeFolder(page);
  await expect.poll(() => page.locator('tbody tr').count()).toBe(13);

  const editor = page.getByRole('form', { name: 'タグを編集' });
  const edit = page.getByRole('button', { name: 'タグを編集' });
  const selectThree = async () => {
    for (const i of firstAlbum.slice(0, 3))
      await page.getByRole('checkbox', { name: `Song ${i + 1}を選択` }).click();
  };
  const fillNewTags = async () => {
    await editor.getByLabel('アルバムアーティスト').fill(newTags.albumArtist);
    await editor.getByLabel('年', { exact: true }).fill(String(newTags.year));
    await editor.getByLabel('ジャンル').fill(newTags.genre);
    await editor.getByLabel('ディスク番号').fill(String(newTags.discNo));
  };
  const resize = (width: number, height: number) =>
    app!.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0]!.setContentSize(...size),
      [width, height] as const,
    );
  await resize(1440, 900);
  await page.getByRole('checkbox', { name: 'Song 9を選択' }).click();
  await edit.click();
  const renumber = editor.getByRole('checkbox', { name: renumberLabel });
  expect(await renumber.count()).toBe(0);
  await editor.getByRole('button', { name: 'キャンセル' }).click();
  for (const number of [5, 7])
    await page.getByRole('checkbox', { name: `Song ${number}を選択` }).click();
  const renumbered = [5, 7, 9].map((number) =>
    join(music, fixtureTrack(number - 1).relPath),
  );
  const beforeRenumber = await Promise.all(
    renumbered.map((path) => parseFile(path)),
  );
  const beforeRenumberAudio = renumbered.map(audioMd5);
  await edit.click();
  expect(await editor.locator('header li').allTextContents()).toEqual([
    'Song 5',
    'Song 7',
    'Song 9',
  ]);
  await renumber.waitFor();
  expect(await renumber.isChecked()).toBe(false);
  const renumberSave = editor.getByRole('button', { name: '保存' });
  expect(await renumberSave.isDisabled()).toBe(true);
  await renumber.click();
  expect(await renumber.isChecked()).toBe(true);
  expect(await editor.getByLabel('曲番号').isDisabled()).toBe(true);
  if (screenshotDir)
    await page.screenshot({
      path: join(screenshotDir, 'd-08d-renumber-1440x900.png'),
      scale: 'css',
    });
  await renumberSave.click();
  await editor.waitFor({ state: 'hidden' });
  const afterRenumber = await Promise.all(
    renumbered.map((path) => parseFile(path)),
  );
  expect(afterRenumber.map(({ common }) => common)).toEqual(
    beforeRenumber.map(({ common }, index) => ({
      ...common,
      trackNumber: index + 1,
    })),
  );
  const renumberedMetadata = await Promise.all(renumbered.map(ffmpegMetadata));
  for (const [index, metadata] of renumberedMetadata.entries()) {
    expect(metadata).toMatch(
      new RegExp(
        `^\\s*(?:track|tracknumber)\\s*:\\s*0*${index + 1}\\s*$`,
        'im',
      ),
    );
  }
  expect(renumbered.map(audioMd5)).toEqual(beforeRenumberAudio);
  for (const number of [5, 7, 9])
    await page.getByRole('checkbox', { name: `Song ${number}を選択` }).click();

  await selectThree();
  const batch = firstAlbum
    .slice(0, 3)
    .map((i) => join(music, fixtureTrack(i).relPath));
  const hashes = batch.map(audioMd5);
  await edit.click();
  await editor.getByText(/^3 曲 ·/).waitFor();
  await fillNewTags();
  await editor.getByRole('button', { name: '保存' }).click();
  await editor.waitFor({ state: 'hidden' });
  for (const [i, path] of batch.entries()) {
    const metadata = await parseFile(path);
    expect(metadata.common).toMatchObject({
      albumArtist: newTags.albumArtist,
      year: newTags.year,
      genres: [newTags.genre],
      discNumber: newTags.discNo,
      title: `Song ${i + 1}`,
      trackNumber: i + 1,
    });
    const stderr = await ffmpegMetadata(path);
    expect(stderr).toMatch(/album_artist\s*:\s*Fixture Ensemble/i);
    expect(stderr).toMatch(/date\s*:\s*2024/i);
    expect(stderr).toMatch(/genre\s*:\s*Electronic/i);
    expect(stderr).toMatch(/disc\s*:\s*2/i);
  }
  expect(batch.map(audioMd5)).toEqual(hashes);
  const updated = await page.evaluate(async () =>
    (await window.tonic.library()).tracks.filter(({ title }) =>
      /^Song [1-3]$/.test(title),
    ),
  );
  expect(updated).toHaveLength(3);
  for (const row of updated) expect(row).toMatchObject(newTags);

  for (const album of ['Three selected songs', 'Album 1']) {
    await edit.click();
    await editor.getByText(/^3 曲 ·/).waitFor();
    await editor.getByLabel('アルバム', { exact: true }).fill(album);
    await editor
      .getByLabel('アルバムアーティスト')
      .fill(fixtureTrack(0).tags?.album_artist ?? '');
    if (album === 'Album 1') await editor.getByLabel('ディスク番号').fill('1');
    await editor.getByRole('button', { name: '保存' }).click();
    await editor.waitFor({ state: 'hidden' });
    for (const i of firstAlbum.slice(0, 3)) {
      const metadata = await parseFile(join(music, fixtureTrack(i).relPath));
      expect(metadata.common.album).toBe(album);
      expect(metadata.common.genres).toEqual([newTags.genre]);
      expect(metadata.common.year).toBe(newTags.year);
      expect(metadata.common.discNumber).toBe(
        album === 'Album 1' ? 1 : newTags.discNo,
      );
    }
  }

  for (const i of firstAlbum.slice(3))
    await page
      .getByRole('cell', { name: `Song ${i + 1}`, exact: true })
      .click({ modifiers: ['Control'] });
  await expect(page.getByText('10 曲を選択中').count()).resolves.toBe(1);

  await page.getByRole('button', { name: 'タグを編集' }).click();
  expect(
    await editor.getByLabel('アルバム', { exact: true }).inputValue(),
  ).toBe('Album 1');
  expect(await editor.getByLabel('タイトル').isDisabled()).toBe(true);
  expect(await editor.getByLabel('タイトル').getAttribute('placeholder')).toBe(
    '複数の値',
  );
  expect(await editor.getByLabel('ジャンル').getAttribute('placeholder')).toBe(
    '複数の値',
  );
  const mixedYear = editor.getByLabel('年', { exact: true });
  expect(await mixedYear.getAttribute('placeholder')).toBe('複数の値');
  const mixedGenre = editor.getByLabel('ジャンル');
  const saveTags = editor.getByRole('button', { name: '保存' });
  await mixedGenre.fill(' ');
  expect(await saveTags.isDisabled()).toBe(true);
  await mixedGenre.clear();
  await mixedYear.fill(' ');
  expect(await saveTags.isDisabled()).toBe(true);
  await mixedYear.fill('2025');
  expect(await saveTags.isEnabled()).toBe(true);
  await mixedYear.clear();
  expect(await saveTags.isDisabled()).toBe(true);
  await editor.getByLabel('アルバム', { exact: true }).clear();
  expect(await saveTags.isEnabled()).toBe(true);
  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'hidden' });

  const runs: number[] = [];
  let album = '';
  for (let run = 1; run <= 5; run++) {
    album = `E2E Album ${run}`;
    await page.getByRole('button', { name: 'タグを編集' }).click();
    await editor.getByLabel('アルバム', { exact: true }).fill(album);
    if (run === 1) {
      await editor.getByRole('button', { name: '画像を選ぶ…' }).click();
      await editor
        .getByText('ジャケットは JPEG か PNG の画像にしてください')
        .waitFor();
    }
    await editor.getByRole('button', { name: '画像を選ぶ…' }).click();
    await editor.getByRole('img', { name: '新しいジャケット' }).waitFor();
    const started = performance.now();
    await editor.getByRole('button', { name: '保存' }).click();
    await expect
      .poll(
        () => page.getByRole('cell', { name: album, exact: true }).count(),
        { interval: 20, timeout: 5000 },
      )
      .toBe(10);
    runs.push(performance.now() - started);
    await editor.waitFor({ state: 'hidden' });
  }
  const median = runs.toSorted((a, b) => a - b)[2]!;
  console.log(
    `[perf] 10-song album + cover save to list updated: ${runs.map((ms) => ms.toFixed(0)).join(', ')} ms; median ${median.toFixed(0)} ms`,
  );
  expect(median).toBeLessThan(5000);

  const image = readFileSync(pngNamedJpg);
  for (const i of firstAlbum) {
    const meta = await parseFile(join(music, fixtureTrack(i).relPath));
    expect(meta.common.album).toBe(album);
    expect(meta.common.title).toBe(`Song ${i + 1}`);
    expect(meta.common.picture).toHaveLength(1);
    expect(meta.common.picture![0]!.format).toBe('image/png');
    expect(Buffer.from(meta.common.picture![0]!.data).equals(image)).toBe(true);
  }

  for (const [theme, name] of [
    ['ダーク', 'dark'],
    ['白黒', 'mono'],
  ] as const) {
    await page.getByRole('button', { name: '設定' }).click();
    await page.getByText(theme, { exact: true }).click();
    await page
      .getByRole('navigation')
      .getByRole('button', { name: '曲', exact: true })
      .click();
    await resize(1440, 900);
    await selectThree();
    await edit.click();
    await fillNewTags();
    const artwork = editor.locator('img[src^="tonic-cover:"]');
    await expect
      .poll(() => artwork.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    const title = editor.getByLabel('タイトル');
    const artist = editor.getByLabel('アーティスト', { exact: true });
    const cover = (await artwork.boundingBox())!;
    const leftInput = (await title.boundingBox())!;
    const leftColumn = (await artist.boundingBox())!;
    const rightInput = (await editor
      .getByLabel('アルバムアーティスト')
      .boundingBox())!;
    expect(cover.width).toBeCloseTo(240);
    expect(leftInput.x).toBeGreaterThan(cover.x + cover.width);
    expect(rightInput.x).toBeGreaterThan(leftColumn.x + leftColumn.width);
    if (screenshotDir)
      await page.screenshot({
        path: join(screenshotDir, `d-08b-${name}-1440x900.png`),
        scale: 'css',
      });
    await resize(800, 640);
    await expectViewportSize(page, 800, 640);
    const stackedTitle = (await title.boundingBox())!;
    const stackedArtist = (await artist.boundingBox())!;
    expect(stackedTitle.y).toBeGreaterThan(cover.y + cover.height);
    expect(stackedTitle.width).toBeGreaterThan(200);
    expect(stackedArtist.x + stackedArtist.width).toBeLessThan(800);
    if (screenshotDir && name === 'dark') {
      await editor.getByLabel('ディスク番号').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: join(screenshotDir, 'd-08b-dark-800x640.png'),
        scale: 'css',
      });
    }
    await editor.getByRole('button', { name: 'キャンセル' }).click();
    await editor.waitFor({ state: 'hidden' });
    await expect
      .poll(() => edit.evaluate((button) => button === document.activeElement))
      .toBe(true);
  }
  await resize(1440, 900);

  await page
    .getByRole('navigation')
    .getByRole('button', { name: 'アルバム', exact: true })
    .click();
  await page.getByRole('button', { name: new RegExp(album) }).click();
  await page.getByRole('cell', { name: 'Song 1', exact: true }).dblclick();
  const bar = page.getByRole('contentinfo', { name: '再生' });
  const play = bar.getByRole('button', { name: '再生', exact: true });
  const pause = bar.getByRole('button', { name: '一時停止', exact: true });
  await expect
    .poll(() => bar.getByText('Song 10').count(), { timeout: 40_000 })
    .toBe(1);
  await expect
    .poll(() => play.count(), {
      timeout: 6000,
    })
    .toBe(1);
  expect(await bar.getByRole('alert').count()).toBe(0);

  const playButton = () => play.count();
  const pauseButton = () => pause.count();
  const elapsedMs = async () => {
    const [m = 0, s = 0] = (await page.getByTestId('elapsed').textContent())!
      .split(':')
      .map(Number);
    return (m * 60 + s) * 1000;
  };
  const saveArtist = async (song: string, artist: string) => {
    await page.getByRole('cell', { name: song, exact: true }).click();
    await page.getByRole('button', { name: 'タグを編集' }).click();
    await editor.getByLabel('アーティスト', { exact: true }).fill(artist);
    await editor.getByRole('button', { name: '保存' }).click();
  };

  const last = join(music, fixtureTrack(9).relPath);
  await saveArtist('Song 10', 'After The End');
  await editor.waitFor({ state: 'hidden', timeout: 5000 });
  expect((await parseFile(last)).common.artist).toBe('After The End');
  expect(await bar.getByText('Song 10').count()).toBe(1);
  await play.click();
  await expect.poll(pauseButton).toBe(1);
  expect(await bar.getByText('Song 10').count()).toBe(1);

  await page
    .getByRole('navigation')
    .getByRole('button', { name: '曲', exact: true })
    .click();
  const longPath = join(music, fixtureTrack(longSong).relPath);
  const before = readFileSync(longPath);
  await page.getByRole('cell', { name: 'Song 13', exact: true }).dblclick();
  await expect.poll(elapsedMs, { timeout: 5000 }).toBeGreaterThan(0);
  await saveArtist('Song 13', 'Never Written');
  await expect
    .poll(() => editor.getByRole('alert').textContent(), { timeout: 5000 })
    .toMatch(/Song 13：.*使用中/);
  console.log(
    `[e2e] playing file: ${await editor.getByRole('alert').textContent()}`,
  );
  expect(readFileSync(longPath).equals(before)).toBe(true);
  expect(await pauseButton()).toBe(1);
  await page.keyboard.press('Escape');
  await editor.waitFor({ state: 'hidden' });

  await pause.click();
  await expect.poll(playButton).toBe(1);
  const at = await elapsedMs();
  await saveArtist('Song 13', 'Paused Edit');
  await editor.waitFor({ state: 'hidden', timeout: 5000 });
  expect((await parseFile(longPath)).common.artist).toBe('Paused Edit');
  expect(await bar.getByText('Song 13').count()).toBe(1);
  expect(await elapsedMs()).toBeGreaterThanOrEqual(at);
  await play.click();
  await expect.poll(elapsedMs, { timeout: 5000 }).toBeGreaterThan(at);
  expect(await bar.getByText('Song 13').count()).toBe(1);

  const failed = await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    const id = tracks.find((track) => track.title === 'Song 13')!.id;
    void window.tonic.toggle();
    return window.tonic.editTags([id], { artist: 'Right After Pause' });
  });
  expect(failed).toEqual([]);
  expect((await parseFile(longPath)).common.artist).toBe('Right After Pause');
}, 150_000);
