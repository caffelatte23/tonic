import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ffmpeg from 'ffmpeg-static';
import { parseFile } from 'music-metadata';
import { _electron } from 'playwright-core';
import { expect, test } from 'vitest';

import bootleg from '../src/main/library/fixtures/bootleg.json';
import { importWelcomeFolder } from './welcome.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const ffmpegPath = ffmpeg as unknown as string;
const audioMd5 = (path: string) =>
  execFileSync(
    ffmpegPath,
    ['-v', 'error', '-i', path, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-'],
    { encoding: 'utf8' },
  ).trim();

test('saves only the picked MusicBrainz tags and cover in the album', async () => {
  const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-lookup-'));
  const music = join(work, 'music');
  mkdirSync(music);
  const paths = ['One', 'Two'].map((name) => join(music, `${name}.flac`));
  for (const [index, path] of paths.entries()) {
    execFileSync(ffmpegPath, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=d=3',
      '-metadata',
      `title=Local ${index + 1}`,
      '-metadata',
      'artist=Local artist',
      '-metadata',
      'album=Local album',
      '-metadata',
      'album_artist=Local artist',
      '-metadata',
      `track=${index + 1}`,
      '-metadata',
      'disc=1',
      '-metadata',
      'genre=Jazz',
      '-metadata',
      `comment=Keep ${index + 1}`,
      path,
    ]);
  }
  const artworkPath = join(work, 'artwork.png');
  execFileSync(ffmpegPath, [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=64x64',
    '-frames:v',
    '1',
    artworkPath,
  ]);
  const artwork = readFileSync(artworkPath);
  const beforeAudio = paths.map(audioMd5);
  const beforeFiles = paths.map((path) => readFileSync(path));
  const beforeTags = await Promise.all(paths.map((path) => parseFile(path)));

  const edition = structuredClone(bootleg);
  edition.media[0]!.tracks = edition.media[0]!.tracks.slice(0, 2);
  for (const track of edition.media[0]!.tracks) track.length = 3000;
  const app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: join(work, 'profile'),
      TONIC_MPV_AO: 'null',
    },
  });
  try {
    await app.evaluate(
      ({ dialog }, { music, edition, artwork }) => {
        dialog.showOpenDialog = async () => ({
          canceled: false,
          filePaths: [music],
        });
        const requests: { url: string; agent: string | null; time: number }[] =
          [];
        Object.assign(globalThis, { lookupRequests: requests });
        let firstOriginal = true;
        globalThis.fetch = async (input, options) => {
          const url = new URL(String(input));
          requests.push({
            url: String(url),
            agent: new Headers(options?.headers).get('user-agent'),
            time: performance.now(),
          });
          if (url.hostname === 'musicbrainz.org') {
            if (url.pathname.endsWith('/release'))
              return Response.json({ releases: [{ id: edition.id }] });
            return Response.json(edition);
          }
          if (url.hostname === 'coverartarchive.org') {
            if (firstOriginal && url.pathname.endsWith('/front')) {
              firstOriginal = false;
              return new Response('GIF89a');
            }
            return new Response(new Uint8Array(artwork), {
              headers: { 'Content-Type': 'image/png' },
            });
          }
          throw new Error('Unexpected lookup host');
        };
      },
      { music, edition, artwork: [...artwork] },
    );

    const requests = () =>
      app.evaluate(
        () =>
          (
            globalThis as typeof globalThis & {
              lookupRequests: {
                url: string;
                agent: string | null;
                time: number;
              }[];
            }
          ).lookupRequests,
      );
    const page = await app.firstWindow();
    await importWelcomeFolder(page);
    await page.getByRole('checkbox', { name: 'Local 1を選択' }).click();
    await page.getByRole('button', { name: 'タグを編集' }).click();
    await page
      .getByRole('button', { name: 'MusicBrainz でアルバムを検索' })
      .click();
    const lookup = page.getByRole('form', { name: 'MusicBrainz の検索語' });
    expect(await lookup.getByLabel('アルバム名').inputValue()).toBe(
      'Local album',
    );
    expect(await lookup.getByLabel('アルバムアーティスト').inputValue()).toBe(
      'Local artist',
    );
    expect(await requests()).toEqual([]);
    await lookup.getByLabel('アルバム名').fill('BOOTLEG');
    await lookup.getByLabel('アルバムアーティスト').fill('米津玄師');
    await lookup.getByRole('button', { name: '検索' }).click();
    await page.getByRole('button', { name: /BOOTLEG 米津玄師/ }).click();
    const year = page.getByRole('checkbox', { name: 'Local 1の年を採用' });
    const title = page.getByRole('checkbox', {
      name: 'Local 1のタイトルを採用',
    });
    const cover = page.getByRole('checkbox', {
      name: 'Local 1のジャケットを採用',
    });
    await cover.waitFor();
    expect(await requests()).toHaveLength(3);
    expect(await year.isChecked()).toBe(true);
    expect(await title.isChecked()).toBe(false);
    expect(await cover.isChecked()).toBe(false);
    await title.click();
    await cover.click();
    const save = page.getByRole('button', { name: '2 曲に選んだ項目を保存' });
    await save.click();
    await page.getByText(/JPEG か PNG/).waitFor();
    expect(paths.map((path) => readFileSync(path))).toEqual(beforeFiles);
    const screenshotDir = process.env.SCREENSHOT_DIR;
    if (screenshotDir)
      await page.screenshot({
        path: join(screenshotDir, 'tag-lookup-cover-error.png'),
      });
    await save.click();
    await lookup.waitFor({ state: 'hidden' });

    const [first, second] = await Promise.all(
      paths.map((path) => parseFile(path)),
    );
    const { picture, ...firstTags } = first!.common;
    expect(firstTags).toEqual({
      ...beforeTags[0]!.common,
      title: edition.media[0]!.tracks[0]!.title,
      date: '2017',
      year: 2017,
    });
    expect(picture?.[0]?.data).toEqual(new Uint8Array(artwork));
    expect(second!.common).toEqual({
      ...beforeTags[1]!.common,
      date: '2017',
      year: 2017,
    });
    expect(paths.map(audioMd5)).toEqual(beforeAudio);
    const calls = await requests();
    expect(calls.map(({ url }) => new URL(url).pathname)).toEqual([
      '/ws/2/release',
      `/ws/2/release/${edition.id}`,
      `/release/${edition.id}/front-250`,
      `/release/${edition.id}/front`,
      `/release/${edition.id}/front`,
    ]);
    expect(new URL(calls[0]!.url).searchParams.get('query')).toBe(
      'release:"BOOTLEG" AND artist:"米津玄師"',
    );
    expect(calls.map(({ agent }) => agent)).toEqual(
      Array.from({ length: 5 }, () =>
        expect.stringMatching(
          /^Tonic\/\S+ \( https:\/\/github\.com\/caffelatte23\/tonic \)$/,
        ),
      ),
    );
    expect(
      calls
        .slice(1)
        .every(({ time }, index) => time - calls[index]!.time >= 1000),
    ).toBe(true);
  } finally {
    await app.close();
    rmSync(work, { recursive: true, force: true });
  }
});
