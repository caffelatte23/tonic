import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  albumKey,
  dayMs,
  type PlaylistId,
  type SmartQuery,
  type TrackId,
} from '@tonic/core';
import { parsePairingOffer, type PairResponse } from '@tonic/core/sync';
import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../scripts/make-fixture-library.ts';
import { openLibrary } from '../src/main/library/library.ts';

// Thirty 2 s songs: Song 1-10 are Album 1, Song 11-20 Album 2, Song 21-30 Album 3.
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-sync-'));
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 30, seconds: 2 });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
}, 30_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

async function launch(userData: string): Promise<Page> {
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: userData,
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, music);
  return app.firstWindow();
}

const shoot = async (page: Page, name: string) => {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, name) });
};

const nav = (page: Page) => page.getByRole('navigation', { name: 'メイン' });
const openSync = (page: Page) =>
  nav(page).getByRole('button', { name: '同期', exact: true }).click();
const album = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'アルバム' })
    .getByRole('checkbox', { name: new RegExp(`^${name}(?![0-9])`) });
const status = (page: Page) => page.getByRole('main').locator('output');

type Stats = { median: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, max: sorted.at(-1)! };
};
const show = ({ median, max }: Stats) =>
  `p50 ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`;

test('in a 10,000-song library with 500 albums and three smart playlists chosen, a check is painted in under 200 ms', async () => {
  const dir = join(work, 'perf');
  const file = join(dir, 'library.db');
  mkdirSync(dir);
  await openLibrary(file, () => {}).close();
  const db = new Database(file);
  db.prepare('insert into roots (id, path) values (1, ?)').run(
    join(dir, 'gone'),
  );
  const track = db.prepare(
    `insert into tracks (rootId, relPath, size, mtimeMs, format, title, artist, album, genre, durationMs, addedAt)
     values (1, ?, ?, 1, 'flac', ?, ?, ?, ?, 180000, ?)`,
  );
  const play = db.prepare(
    `insert into play_events (id, trackId, kind, at, source) values (?, ?, 'play', ?, 'pc')`,
  );
  const genres = ['Jazz', 'Pop', 'ロック', 'Ambient', 'Classical'];
  db.transaction(() => {
    for (let id = 1; id <= 10_000; id++) {
      const albumNo = id % 500;
      track.run(
        `a/${id}.flac`,
        30_000_000 + id,
        `Song ${(id * 7919) % 10_000}`,
        `Artist ${albumNo % 300}`,
        `Album ${albumNo}`,
        genres[id % 5]!,
        Date.now() - (id % 730) * dayMs,
      );
      if (id % 2 === 1)
        for (let n = 0; n < (id % 13) + 1; n++)
          play.run(`p${id}-${n}`, id, Date.now() - n * dayMs);
    }
  })();
  db.close();
  const library = openLibrary(file, () => {});
  const rule = (field: SmartQuery['rules'][number]): SmartQuery => ({
    match: 'all',
    rules: [field],
    sort: { by: 'title', desc: false },
    limit: null,
  });
  const smart = [
    library.createSmartPlaylist(
      'よく聴く',
      rule({ field: 'playCount', op: 'atLeast', value: 1 }),
    ),
    library.createSmartPlaylist(
      '最近',
      rule({ field: 'addedAt', op: 'within', days: 365 }),
    ),
    library.createSmartPlaylist(
      'Jazz 以外',
      rule({ field: 'genre', op: 'isNot', value: 'Jazz' }),
    ),
  ];
  await library.close();
  writeFileSync(
    join(dir, 'sync-selection.json'),
    JSON.stringify({ playlists: smart, albums: [] }),
  );

  const page = await launch(dir);
  await openSync(page);
  await album(page, 'Album 0').waitFor();
  await expect
    .poll(() => status(page).first().textContent())
    .toMatch(/^選んだ曲 \d+ 曲/);
  // per check: a click on the first album's box, to the count changing, then the frame after it, then the
  // task after that frame, when its paint is done
  const check = () =>
    page.evaluate(async () => {
      const box = document.querySelector<HTMLElement>(
        'ul[aria-label="アルバム"] [role=checkbox]',
      )!;
      const output = document.querySelector('main output')!;
      const before = output.textContent;
      const started = performance.now();
      box.click();
      while (output.textContent === before)
        await new Promise(requestAnimationFrame);
      const counted = performance.now() - started;
      await new Promise(requestAnimationFrame);
      await new Promise((resolve) => setTimeout(resolve));
      return {
        counted,
        painted: performance.now() - started,
        shown: output.textContent,
      };
    });
  const painted: number[] = [];
  const counted: number[] = [];
  const shown = new Set<string>();
  for (let i = 0; i < 22; i++) {
    const run = await check();
    shown.add(run.shown!);
    if (i >= 2) {
      painted.push(run.painted);
      counted.push(run.counted);
    }
  }
  // the box goes on and off: two totals, the songs of three smart playlists with and without Album 0
  expect(shown.size).toBe(2);
  await shoot(page, 'pr11-sync-10k.png');
  console.log(
    `[perf] sync check to painted, 10,000 songs, 500 albums, 3 smart playlists, 20 runs: ${show(stats(painted))}; count changed ${show(stats(counted))}`,
  );
  expect(stats(painted).max).toBeLessThan(200);
}, 120_000);

test('two albums and a playlist that overlaps one count each song once, against the phone free space, and stay chosen after a restart', async () => {
  const userData = join(work, 'profile');
  let page = await launch(userData);
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  // the song table draws only the rows in view, so count what main has
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.tonic.library()).tracks.length),
    )
    .toBe(30);

  // Song 1, Song 2 (Album 1) and Song 25 (Album 3)
  const ids = await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    const id = (title: string) => tracks.find((t) => t.title === title)!.id;
    return [id('Song 1'), id('Song 2'), id('Song 25')];
  });
  await page.evaluate(
    (ids) => window.tonic.createPlaylist('ドライブ', ids as TrackId[]),
    ids,
  );

  await openSync(page);
  await page.getByText('スマホがまだペアリングされていません').waitFor();
  await album(page, 'Album 1').click();
  await album(page, 'Album 2').click();
  await page.getByRole('checkbox', { name: 'ドライブ' }).click();

  // Album 1 and 2 whole, plus Song 25; Song 1 and 2 once
  const chosen = [...Array(20).keys(), 24];
  const sum = chosen.reduce(
    (total, i) => total + statSync(join(music, fixtureTrack(i).relPath)).size,
    0,
  );
  await expect
    .poll(() => status(page).getAttribute('title'))
    .toBe(`${sum.toLocaleString()} バイト`);
  expect(await status(page).textContent()).toMatch(/^選んだ曲 21 曲・/);
  await shoot(page, 'pr11-sync-chosen.png');

  // a phone pairs, then reports its storage
  const { url } = await page.evaluate(() => window.tonic.pairingQr());
  const offer = parsePairingOffer(url)!;
  const base = `http://127.0.0.1:${offer.port}/v1`;
  const { token } = (await (
    await fetch(`${base}/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: offer.code, deviceName: 'e2e phone' }),
    })
  ).json()) as PairResponse;
  await page.getByText('スマホの空き容量はまだ届いていません').waitFor();
  const report = (freeBytes: number) =>
    fetch(`${base}/storage`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ freeBytes, totalBytes: 128e9 }),
    }).then((r) => r.status);

  const free = sum * 4;
  expect(await report(free)).toBe(204);
  await page.getByText(/^e2e phone の空き /).waitFor();
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/（空きの 25%）$/);
  const meter = page.getByRole('meter', {
    name: 'e2e phone の空きに対する選んだ曲',
  });
  expect(await meter.evaluate((m: HTMLMeterElement) => m.value / m.max)).toBe(
    sum / free,
  );
  await shoot(page, 'pr11-sync-fits.png');

  expect(await report(sum - 1_000_000)).toBe(204);
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/多く、入りきりません）$/);
  await shoot(page, 'pr11-sync-over.png');
  expect(await report(free)).toBe(204);
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/（空きの 25%）$/);

  // the save waits out a short pause: leave the screen and close, then the choice is back
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  await expect
    .poll(() => existsSync(join(userData, 'sync-selection.json')))
    .toBe(true);
  await app!.close();
  page = await launch(userData);
  await openSync(page);
  await expect
    .poll(() => status(page).getAttribute('title'))
    .toBe(`${sum.toLocaleString()} バイト`);
  for (const name of ['Album 1', 'Album 2'])
    expect(await album(page, name).getAttribute('aria-checked')).toBe('true');
  expect(await album(page, 'Album 3').getAttribute('aria-checked')).toBe(
    'false',
  );
  expect(
    await page
      .getByRole('checkbox', { name: 'ドライブ' })
      .getAttribute('aria-checked'),
  ).toBe('true');
  await page.getByText(/^e2e phone の空き /).waitFor();
  const playlistId = await page.evaluate(
    async () =>
      (await window.tonic.library()).playlists.find(
        (p) => p.name === 'ドライブ',
      )!.id,
  );
  expect(await page.evaluate(() => window.tonic.syncSelection())).toEqual({
    playlists: [playlistId as PlaylistId],
    albums: ['Album 1', 'Album 2'].map((name) =>
      albumKey({ album: name, albumArtist: 'Aoi Hoshino', artist: null }),
    ),
  });
}, 90_000);
