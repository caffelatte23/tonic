import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  dayMs,
  evaluate,
  type SmartQuery,
  type SmartTrack,
  type TrackId,
} from '@tonic/core';
import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { openLibrary } from '../src/main/library/library.ts';

// Twelve 2 s songs: Song 1-10 are album 1 (Jazz), Song 11-12 album 2 (Pop). A song counts as played after 1 s.
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-smart-'));
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 2 });
}, 120_000);

// closing while mpv lets go of its audio can take a while on a loaded machine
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
const titles = (page: Page, playlist: string) =>
  page
    .getByRole('list', { name: playlist })
    .locator('li[data-index]')
    .evaluateAll((rows) =>
      rows.map((row) => row.getAttribute('aria-label') ?? ''),
    );
/** The "N 曲 · m:ss" line under the playlist's name. */
const songCount = async (page: Page) =>
  Number(
    (await page.getByRole('main').getByRole('status').textContent())!.split(
      ' ',
    )[0],
  );
async function choose(page: Page, select: string, option: string) {
  await page.getByRole('combobox', { name: select }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

type Stats = { median: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, max: sorted.at(-1)! };
};
const show = ({ median, max }: Stats) =>
  `p50 ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`;

const now = Date.UTC(2026, 11, 3);
const genres = ['Jazz', 'Pop', 'ロック', 'Ambient', 'Classical'];
/** 10,000 songs: half played, added over two years, five genres, titles that sort with numbers. */
const synthetic: SmartTrack[] = Array.from({ length: 10_000 }, (_, i) => ({
  id: (i + 1) as TrackId,
  title: `Song ${(i * 7919) % 10_000}`,
  artist: `Artist ${i % 300}`,
  genre: genres[i % 5]!,
  playCount: i % 2 === 0 ? 0 : (i % 13) + 1,
  lastPlayedAt: i % 2 === 0 ? null : now - (i % 90) * dayMs,
  addedAt: now - (i % 730) * dayMs,
}));
const heavy: SmartQuery = {
  match: 'all',
  rules: [
    { field: 'playCount', op: 'atLeast', value: 1 },
    { field: 'addedAt', op: 'within', days: 365 },
    { field: 'genre', op: 'isNot', value: 'Pop' },
  ],
  sort: { by: 'title', desc: false },
  limit: 500,
};

// first, before any app is launched: a closing app's work on the same CPU skews it several-fold
test('evaluate over 10,000 songs stays under 200 ms', () => {
  const time = (query: SmartQuery) => {
    const runs: number[] = [];
    for (let i = 0; i < 32; i++) {
      const started = performance.now();
      evaluate(synthetic, query, now);
      if (i >= 2) runs.push(performance.now() - started);
    }
    return stats(runs);
  };
  const picked = evaluate(synthetic, heavy, now).length;
  const full = time(heavy);
  // the same filter, sorted by a number instead of a title; then every song, by title
  const byNumber = time({ ...heavy, sort: { by: 'addedAt', desc: true } });
  const allByTitle = time({ ...heavy, rules: [], limit: null });
  const allByCount = time({
    ...heavy,
    rules: [],
    limit: null,
    sort: { by: 'playCount', desc: true },
  });
  console.log(
    `[perf] evaluate, 10,000 songs, 30 runs: 3 rules + title sort + limit (${picked} picked) ${show(full)}; ` +
      `same, numeric sort ${show(byNumber)}; no rules, title sort ${show(allByTitle)}; ` +
      `no rules, play count sort (ties by title) ${show(allByCount)}`,
  );
  expect(full.max).toBeLessThan(200);
  expect(allByTitle.max).toBeLessThan(200);
  expect(allByCount.max).toBeLessThan(200);
});

test('in a 10,000-song library, a rule edit is painted in under 200 ms', async () => {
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
     values (1, ?, 1, 1, 'flac', ?, ?, ?, ?, 180000, ?)`,
  );
  const play = db.prepare(
    `insert into play_events (id, trackId, kind, at, source) values (?, ?, 'play', ?, 'pc')`,
  );
  db.transaction(() => {
    for (const t of synthetic) {
      track.run(
        `a/${t.id}.flac`,
        t.title,
        t.artist,
        `Album ${t.id % 1000}`,
        t.genre,
        Date.now() - (now - t.addedAt),
      );
      for (let n = 0; n < t.playCount; n++)
        play.run(`p${t.id}-${n}`, t.id, Date.now() - n * dayMs);
    }
  })();
  db.close();
  const library = openLibrary(file, () => {});
  library.createSmartPlaylist('重い', heavy);
  await library.close();

  const page = await launch(dir);
  await nav(page).getByRole('button', { name: '重い' }).click();
  await expect.poll(() => songCount(page)).toBe(500);
  await shoot(page, 'pr09-smart-10k.png');
  // per edit: the limit field's text replaced, from the input event to the count changing, then the frame
  // after it, then the task after that frame, when its paint is done
  const edit = (limit: string) =>
    page.evaluate(async (limit) => {
      const field = document.querySelector<HTMLInputElement>(
        'input[aria-label="件数の上限"]',
      )!;
      const status = document.querySelector('main output')!;
      const before = status.textContent;
      field.focus();
      field.select();
      const started = performance.now();
      document.execCommand('insertText', false, limit);
      while (status.textContent === before)
        await new Promise(requestAnimationFrame);
      const counted = performance.now() - started;
      await new Promise(requestAnimationFrame);
      await new Promise((resolve) => setTimeout(resolve));
      const painted = performance.now() - started;
      field.blur();
      return { counted, painted, shown: status.textContent };
    }, limit);
  const painted: number[] = [];
  const counted: number[] = [];
  for (let i = 0; i < 22; i++) {
    const limit = i % 2 === 0 ? '100' : '500';
    const run = await edit(limit);
    expect(run.shown).toMatch(new RegExp(`^${limit} 曲`));
    if (i >= 2) {
      painted.push(run.painted);
      counted.push(run.counted);
    }
    // the save after the pause reloads the library; let it land before the next edit
    await page.waitForTimeout(700);
  }
  console.log(
    `[perf] rule edit (limit field) to painted, 10,000 songs, 20 runs: ${show(stats(painted))}; count changed ${show(stats(counted))}`,
  );
  expect(stats(painted).max).toBeLessThan(200);
}, 120_000);

test('a smart playlist fills itself from plays, follows a rule change at once, and keeps its rule across a restart', async () => {
  const userData = join(work, 'profile');
  let page = await launch(userData);
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => page.locator('tbody tr').count()).toBe(12);

  await nav(page)
    .getByRole('button', { name: '＋ 新しいプレイリスト' })
    .click();
  await page
    .getByRole('textbox', { name: 'プレイリストの名前' })
    .press('Enter');
  await nav(page)
    .getByRole('button', { name: '＋ 新しいスマートプレイリスト' })
    .click();
  const field = page.getByRole('textbox', { name: 'プレイリストの名前' });
  await expect
    .poll(() => field.evaluate((e) => e === document.activeElement))
    .toBe(true);
  await field.fill('よく聴く');
  await field.press('Enter');
  const smartButton = nav(page).getByRole('button', {
    name: 'よく聴く',
    exact: true,
  });
  await expect.poll(() => smartButton.count()).toBe(1);
  // a new one picks the songs played at least once: none yet
  expect(
    await page.getByRole('combobox', { name: '条件 1 の項目' }).textContent(),
  ).toContain('再生回数');
  expect(await songCount(page)).toBe(0);
  await page.getByText('条件に合う曲はありません').waitFor();
  await shoot(page, 'pr09-editor-empty.png');

  // the smart one is not offered as a place to add songs
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  await page
    .locator('tbody tr', {
      has: page.getByRole('cell', { name: 'Song 3', exact: true }),
    })
    .click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'プレイリストに追加' }).hover();
  await page
    .getByRole('menuitem', { name: '新しいプレイリスト', exact: true })
    .waitFor();
  expect(await page.getByRole('menuitem', { name: 'よく聴く' }).count()).toBe(
    0,
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // play Song 3 past the threshold, then watch the playlist without touching it
  await page.getByRole('cell', { name: 'Song 3', exact: true }).dblclick();
  await smartButton.click();
  await expect
    .poll(() => titles(page, 'よく聴く'), { timeout: 10_000 })
    .toContain('Song 3');
  await page
    .getByRole('contentinfo', { name: '再生' })
    .getByRole('button', { name: '一時停止' })
    .click();
  const played = await titles(page, 'よく聴く');
  // only songs the queue reached: it started at Song 3
  expect(played).not.toContain('Song 1');
  expect(played).not.toContain('Song 2');
  await shoot(page, 'pr09-smart-played.png');

  // a genre rule: the count is the genre view's count for Jazz
  await choose(page, '条件 1 の項目', 'ジャンル');
  await choose(page, '条件 1 のジャンル', 'Jazz');
  await expect.poll(() => songCount(page)).toBe(10);
  await shoot(page, 'pr09-editor-genre.png');
  await nav(page)
    .getByRole('button', { name: 'ジャンル', exact: true })
    .click();
  await page.getByRole('main').getByRole('button', { name: /^Jazz/ }).click();
  const jazz = Number(
    (await page.locator('main h2 + p').textContent())!.split(' ')[0],
  );
  expect(jazz).toBe(10);
  await shoot(page, 'pr09-nav-both.png');

  // the edit was saved after its pause
  const stored = () => {
    const db = new Database(join(userData, 'library.db'), { readonly: true });
    try {
      return db
        .prepare(`select rule from playlists where name = 'よく聴く'`)
        .pluck()
        .get() as string;
    } finally {
      db.close();
    }
  };
  await expect
    .poll(() => JSON.parse(stored()).rules)
    .toEqual([{ field: 'genre', op: 'is', value: 'Jazz' }]);

  await app!.close();
  page = await launch(userData);
  await nav(page)
    .getByRole('button', { name: 'よく聴く', exact: true })
    .click({ timeout: 10_000 });
  await expect
    .poll(() =>
      page.getByRole('combobox', { name: '条件 1 の項目' }).textContent(),
    )
    .toContain('ジャンル');
  expect(
    await page
      .getByRole('combobox', { name: '条件 1 のジャンル' })
      .textContent(),
  ).toContain('Jazz');
  await expect.poll(() => songCount(page)).toBe(jazz);
}, 90_000);
