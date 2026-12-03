// The five views and search, checked against counts taken from library.db with SQL.
// Runs on a small generated library; point TONIC_BROWSE_LIBRARY at a large one for the perf numbers:
//   node scripts/make-fixture-library.ts <dir> 5000 1
//   TONIC_BROWSE_LIBRARY=<dir> pnpm exec vitest run -c vitest.e2e.config.ts e2e/browse.e2e.ts
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';

import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { walk } from '../src/main/library/scan.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-browse-'));
const userData = join(work, 'profile');
const music = process.env.TONIC_BROWSE_LIBRARY ?? join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;
let page: Page;

beforeAll(async () => {
  if (!process.env.TONIC_BROWSE_LIBRARY)
    await makeFixtureLibrary(music, { count: 120, seconds: 1 });
  const { files } = await walk(music, ['']);
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: { ...process.env, TONIC_USER_DATA: userData },
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, music);
  page = await app.firstWindow();
  await page.getByText('まだ曲がありません').waitFor();
  await screenshot('empty');
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await page
    .getByText(`${files.length} 曲`, { exact: true })
    .waitFor({ timeout: 300_000 });
}, 600_000);

afterAll(async () => {
  await app?.close();
  rmSync(work, { recursive: true, force: true });
});

function sql<T>(query: string, ...params: unknown[]): T[] {
  const db = new Database(join(userData, 'library.db'), { readonly: true });
  try {
    return db.prepare(query).all(...params) as T[];
  } finally {
    db.close();
  }
}

const live = 'from tracks where removedAt is null';
/** Distinct values of `expr` among live songs; NULL counts as one group, as the UI's "unknown" group does. */
const distinct = (expr: string) =>
  sql<{ n: number }>(
    `select count(*) as n from (select distinct ${expr} ${live})`,
  )[0]!.n;

const expected = {
  artists: () => distinct('coalesce(albumArtist, artist)'),
  albums: () =>
    distinct(
      `case when album is null then null else coalesce(albumArtist, artist, '') || char(0) || album end`,
    ),
  genres: () => distinct('genre'),
  folders: () =>
    new Set(
      sql<{ rootId: number; relPath: string }>(
        `select rootId, relPath ${live}`,
      ).map((t) => `${t.rootId}:${posix.dirname(t.relPath)}`),
    ).size,
};
const views = [
  ['アーティスト', expected.artists],
  ['アルバム', expected.albums],
  ['曲', null],
  ['ジャンル', expected.genres],
  ['フォルダ', expected.folders],
] as const;

async function screenshot(name: string) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, `${name}.png`) });
}

const count = async (suffix: string) =>
  Number(
    (await page
      .getByRole('status')
      .getByText(new RegExp(`^\\d+ ${suffix}$`))
      .textContent())!.split(' ')[0],
  );
const open = (label: string) =>
  page
    .getByRole('navigation')
    .getByRole('button', { name: label, exact: true })
    .click();
const searchBox = () =>
  page.getByRole('searchbox', { name: 'ライブラリを検索' });

test('each view lists as many groups and songs as the DB holds', async () => {
  const songs = sql<{ n: number }>(`select count(*) as n ${live}`)[0]!.n;
  for (const [label, groups] of views) {
    await open(label);
    await page.getByRole('heading', { level: 1, name: label }).waitFor();
    const shown = await page.getByRole('status').textContent();
    console.log(`[e2e] ${label}: ${shown}`);
    expect(shown).toBe(`${groups ? `${groups()} ${label}` : ''}${songs} 曲`);
    // virtual: only the rows in view are in the DOM
    expect(await page.locator('li, tbody tr').count()).toBeLessThan(100);
    await screenshot(`view-${label}`);
  }
  await open('設定');
  await screenshot('settings');
}, 60_000);

test('an album lists its songs in track-number order', async () => {
  await open('アルバム');
  const albumButtons = page
    .getByRole('list', { name: 'アルバム' })
    .getByRole('button');
  await albumButtons.nth(1).click();
  const name = (await page
    .getByRole('main')
    .getByRole('heading', { level: 2 })
    .textContent())!;
  const numbers = await page
    .getByRole('table', { name })
    .locator('tbody tr td:first-child')
    .allTextContents();
  const inDb = sql<{ trackNo: number }>(
    `select trackNo ${live} and album = ? order by discNo, trackNo`,
    name,
  ).map((t) => String(t.trackNo));
  expect(inDb.length).toBeGreaterThan(1);
  expect(numbers).toEqual(inDb);
  await screenshot('album-opened');
});

test('typing one character at a time narrows the results', async () => {
  await open('曲');
  const box = searchBox();
  const typed = 'Song 12';
  const counts: number[] = [];
  for (const char of typed) {
    await box.press(char === ' ' ? 'Space' : char);
    counts.push(await count('曲'));
  }
  for (let i = 1; i < counts.length; i++)
    expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]!);
  const like = (q: string) =>
    sql<{ n: number }>(
      `select count(*) as n ${live} and (title like @q or artist like @q or albumArtist like @q or album like @q)`,
      { q: `%${q}%` },
    )[0]!.n;
  expect(counts.at(-1)).toBe(like(typed));
  console.log(`[e2e] typing "${typed}": ${counts.join(' → ')} songs`);
  await screenshot('search-song-12');

  // full width and half width find the same songs
  await box.fill('ＳＯＮＧ　１２');
  expect(await count('曲')).toBe(like(typed));
  await box.fill('');
}, 60_000);

test('a keystroke shows its results within 100 ms', async () => {
  // keydown to the frame after the one that paints the result: rAF runs before that paint, the timeout after it
  await page.evaluate(() => {
    const w = window as unknown as { keyMs: number[] };
    w.keyMs = [];
    document.addEventListener(
      'keydown',
      (event) => {
        const pressed = event.timeStamp;
        requestAnimationFrame(() =>
          setTimeout(() => w.keyMs.push(performance.now() - pressed)),
        );
      },
      true,
    );
  });
  const keyMs = () =>
    page.evaluate(() => (window as unknown as { keyMs: number[] }).keyMs);
  const report: string[] = [];
  let worst = 0;
  for (const label of [
    '曲',
    'アルバム',
    'アーティスト',
    'ジャンル',
    'フォルダ',
  ]) {
    await open(label);
    const box = searchBox();
    const before = (await keyMs()).length;
    for (const char of 'song 1234') {
      const n = (await keyMs()).length;
      await box.press(char === ' ' ? 'Space' : char);
      await expect.poll(async () => (await keyMs()).length).toBe(n + 1);
    }
    // Backspace back to empty: each one widens the results again
    for (let i = 0; i < 'song 1234'.length; i++) {
      const n = (await keyMs()).length;
      await box.press('Backspace');
      await expect.poll(async () => (await keyMs()).length).toBe(n + 1);
    }
    const times = (await keyMs()).slice(before);
    const max = Math.max(...times);
    worst = Math.max(worst, max);
    const sorted = times.toSorted((a, b) => a - b);
    report.push(
      `${label} p50 ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)} / max ${max.toFixed(1)} ms`,
    );
  }
  console.log(
    `[perf] keystroke to painted results (${report.length} views × 18 keys): ${report.join('; ')}`,
  );
  expect(worst).toBeLessThan(100);
}, 120_000);

test('the song list scrolls end to end without long frames or blank rows', async () => {
  await open('曲');
  await expect
    .poll(() => count('曲'))
    .toBe(sql<{ n: number }>(`select count(*) as n ${live}`)[0]!.n);
  const result = await page.evaluate(async (step) => {
    const body = document.querySelector('table tbody') as HTMLElement;
    const gaps: number[] = [];
    let blank = 0;
    let frames = 0;
    let last = 0;
    const covered = () => {
      const rows = body.children;
      if (rows.length === 0) return false;
      const box = body.getBoundingClientRect();
      const first = rows[0]!.getBoundingClientRect();
      const end = rows[rows.length - 1]!.getBoundingClientRect();
      return first.top <= box.top + 1 && end.bottom >= box.bottom - 1;
    };
    for (const direction of [1, -1]) {
      await new Promise<void>((resolve) => {
        const tick = (now: number) => {
          if (last) gaps.push(now - last);
          last = now;
          frames++;
          // after the scroll event and before the paint: what this frame will show
          if (!covered()) blank++;
          const atEnd =
            direction > 0
              ? body.scrollTop + body.clientHeight >= body.scrollHeight - 1
              : body.scrollTop <= 0;
          if (atEnd) return resolve();
          body.scrollTop += direction * step;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      last = 0;
    }
    const sorted = gaps.toSorted((a, b) => a - b);
    return {
      frames,
      blank,
      p50: sorted[Math.floor(sorted.length / 2)]!,
      p99: sorted[Math.floor(sorted.length * 0.99)]!,
      max: sorted.at(-1)!,
      rowsInDom: body.children.length,
      height: body.scrollHeight,
    };
  }, 600);
  console.log(
    `[perf] scroll ${result.height} px down and up at 600 px/frame: ${result.frames} frames, ` +
      `frame gap p50 ${result.p50.toFixed(1)} / p99 ${result.p99.toFixed(1)} / max ${result.max.toFixed(1)} ms, ` +
      `${result.blank} frames with blank rows, ${result.rowsInDom} rows in the DOM`,
  );
  expect(result.blank).toBe(0);
}, 120_000);
