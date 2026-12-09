import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { openLibrary } from '../src/main/library/library.ts';

import type { TrackId } from '@tonic/core';

// Six 2 s songs of one album: short enough to hear a playlist through.
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-playlists-'));
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 6, seconds: 2 });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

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
const playing = (page: Page) =>
  page
    .getByRole('contentinfo', { name: '再生' })
    .locator('p')
    .first()
    .textContent()
    .then((text) => text ?? '');
const songRow = (page: Page, title: string) =>
  page.locator('tbody tr', {
    has: page.getByRole('cell', { name: title, exact: true }),
  });
const entries = (page: Page, playlist: string) =>
  page.getByRole('list', { name: playlist }).locator('li[data-index]');
const titles = (page: Page, playlist: string) =>
  entries(page, playlist).evaluateAll((rows) =>
    rows.map((row) => row.getAttribute('aria-label') ?? ''),
  );

async function makePlaylist(page: Page, name: string) {
  await nav(page)
    .getByRole('button', { name: '新しいプレイリスト', exact: true })
    .click();
  await page.getByRole('menuitem', { name: '自分で選ぶ' }).click();
  const field = page.getByRole('textbox', { name: 'プレイリストの名前' });
  await expect
    .poll(() => field.evaluate((e) => e === document.activeElement))
    .toBe(true);
  await field.fill(name);
  await field.press('Enter');
  await expect
    .poll(() => nav(page).getByRole('button', { name, exact: true }).count())
    .toBe(1);
}

async function addTo(page: Page, title: string, playlist: string) {
  await songRow(page, title).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'プレイリストに追加' }).hover();
  await page.getByRole('menuitem', { name: playlist, exact: true }).click();
}

test('three playlists, songs added and reordered, survive a restart, and play top to bottom', async () => {
  const userData = join(work, 'profile');
  let page = await launch(userData);
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => page.locator('tbody tr').count()).toBe(6);

  for (const name of ['朝', '夜', '散歩']) await makePlaylist(page, name);
  await shoot(page, 'pr08-nav.png');

  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  // one song, then three selected at once
  await addTo(page, 'Song 1', '朝');
  await songRow(page, 'Song 2').click();
  await songRow(page, 'Song 3').click({ modifiers: ['Control'] });
  await songRow(page, 'Song 5').click({ modifiers: ['Control'] });
  await songRow(page, 'Song 3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'プレイリストに追加' }).hover();
  await page.getByRole('menuitem', { name: '朝', exact: true }).waitFor();
  await shoot(page, 'pr08-menu.png');
  await page.getByRole('menuitem', { name: '朝', exact: true }).click();
  await addTo(page, 'Song 6', '夜');
  await addTo(page, 'Song 4', '散歩');
  await addTo(page, 'Song 1', '散歩');

  await nav(page).getByRole('button', { name: '朝', exact: true }).click();
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 5']);
  // drag Song 5 onto Song 1, then Song 1 one down with the keyboard, then Song 2 out with Delete
  const entry = (title: string) =>
    page.getByRole('listitem', { name: title, exact: true });
  await entry('Song 5').dragTo(entry('Song 1'));
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 5', 'Song 1', 'Song 2', 'Song 3']);
  // two moves back to back, faster than the library reloads: the moved row keeps the focus and the second builds on the first
  await entry('Song 1').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 5', 'Song 2', 'Song 3', 'Song 1']);
  await entry('Song 2').press('Delete');
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 5', 'Song 3', 'Song 1']);
  // the panel finds only songs not yet in, and + puts one last
  const panel = page.getByRole('complementary', { name: '曲を追加' });
  await panel.getByRole('searchbox').fill('Song');
  await expect
    .poll(() =>
      panel
        .getByRole('button', { name: /を追加$/ })
        .evaluateAll((buttons) =>
          buttons.map((b) => b.getAttribute('aria-label')),
        ),
    )
    .toEqual(['Song 2 を追加', 'Song 4 を追加', 'Song 6 を追加']);
  await panel.getByRole('button', { name: 'Song 4 を追加' }).click();
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 5', 'Song 3', 'Song 1', 'Song 4']);
  await shoot(page, 'pr08-playlist.png');

  await app!.close();
  page = await launch(userData);
  // a cold start under a loaded machine can take a few seconds
  await expect
    .poll(
      () =>
        nav(page)
          .getByRole('button')
          .evaluateAll((buttons) => buttons.map((b) => b.textContent)),
      { timeout: 10_000 },
    )
    .toEqual(
      expect.arrayContaining(['朝', '夜', '散歩', '新しいプレイリスト']),
    );
  await nav(page).getByRole('button', { name: '散歩', exact: true }).click();
  await expect.poll(() => titles(page, '散歩')).toEqual(['Song 4', 'Song 1']);
  await nav(page).getByRole('button', { name: '朝', exact: true }).click();
  await expect
    .poll(() => titles(page, '朝'))
    .toEqual(['Song 5', 'Song 3', 'Song 1', 'Song 4']);

  await page
    .getByRole('main')
    .getByRole('button', { name: '再生', exact: true })
    .click();
  const order: string[] = [];
  await expect
    .poll(
      async () => {
        const now = await playing(page);
        if (now && order.at(-1) !== now) order.push(now);
        return order.length;
      },
      { timeout: 20_000, interval: 100 },
    )
    .toBe(4);
  expect(order).toEqual(['Song 5', 'Song 3', 'Song 1', 'Song 4']);
}, 90_000);

test('rename and delete: the name is saved, Esc keeps the old one, delete asks first', async () => {
  const page = await launch(join(work, 'profile-rename'));
  await makePlaylist(page, '仮');
  const heading = page.getByRole('heading', { level: 1 });
  await heading.getByRole('button').click();
  const field = page.getByRole('textbox', { name: 'プレイリストの名前' });
  await field.fill('捨てる名前');
  await field.press('Escape');
  await expect.poll(() => heading.textContent()).toBe('仮');
  await heading.getByRole('button').click();
  await field.fill('  本番  ');
  await field.press('Enter');
  await expect.poll(() => heading.textContent()).toBe('本番');

  await page.getByRole('button', { name: '削除' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  expect(await nav(page).getByRole('button', { name: '本番' }).count()).toBe(1);
  await page.getByRole('button', { name: '削除' }).click();
  await dialog.getByRole('button', { name: '削除' }).click();
  await expect
    .poll(() => nav(page).getByRole('button', { name: '本番' }).count())
    .toBe(0);
  const db = new Database(join(work, 'profile-rename', 'library.db'), {
    readonly: true,
  });
  expect(
    db
      .prepare('select name, removedAt is not null as gone from playlists')
      .all(),
  ).toEqual([{ name: '本番', gone: 1 }]);
  db.close();
}, 60_000);

type Stats = { median: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, max: sorted.at(-1)! };
};
const show = ({ median, max }: Stats) =>
  `p50 ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`;

test('a 500-song playlist opens, from the nav click to its rows painted, in under 200 ms', async () => {
  // 10,000 songs under a folder that does not exist, so no scan touches them
  const dir = join(work, 'perf');
  const file = join(dir, 'library.db');
  mkdirSync(dir);
  await openLibrary(file, () => {}).close();
  const db = new Database(file);
  db.prepare('insert into roots (id, path) values (1, ?)').run(
    join(dir, 'gone'),
  );
  const track = db.prepare(
    `insert into tracks (rootId, relPath, size, mtimeMs, format, title, artist, album, durationMs)
     values (1, ?, 1, 1, 'flac', ?, 'Artist', ?, 180000)`,
  );
  db.transaction(() => {
    for (let i = 0; i < 10_000; i++)
      track.run(`a/${i}.flac`, `Song ${i}`, `Album ${i % 1000}`);
  })();
  db.close();
  const library = openLibrary(file, () => {});
  library.createPlaylist(
    '大きい',
    Array.from({ length: 500 }, (_, i) => (1 + i * 17) as TrackId),
  );
  library.createPlaylist('小さい', [1 as TrackId]);
  await library.close();

  const page = await launch(dir);
  await nav(page).getByRole('button', { name: '大きい' }).waitFor();
  // per open: the click to React's first commit; to the frame that has the list filled (the list mounts not
  // knowing its height, draws a few rows, then fills the window once it is measured); to the task after that
  // frame, when its paint is done
  const open = (name: string) =>
    page.evaluate(async (name) => {
      const button = [...document.querySelectorAll('nav button')].find(
        (b) => b.textContent === name,
      ) as HTMLButtonElement;
      const rows = () =>
        document.querySelectorAll(`ul[aria-label="${name}"] li[data-index]`)
          .length;
      const started = performance.now();
      button.click();
      await Promise.resolve();
      const first = rows();
      const committed = performance.now() - started;
      await new Promise(requestAnimationFrame);
      // a list longer than its first few rows refills before it is done
      for (let frame = 0; rows() === first && first > 1 && frame < 30; frame++)
        await new Promise(requestAnimationFrame);
      const filled = performance.now() - started;
      await new Promise((resolve) => setTimeout(resolve));
      const painted = performance.now() - started;
      return { first, rows: rows(), committed, filled, painted };
    }, name);

  const big: { committed: number[]; filled: number[]; painted: number[] } = {
    committed: [],
    filled: [],
    painted: [],
  };
  const small: number[] = [];
  let drawn = { first: 0, rows: 0 };
  for (let i = 0; i < 32; i++) {
    const a = await open('大きい');
    const b = await open('小さい');
    if (i < 2) continue;
    drawn = a;
    big.committed.push(a.committed);
    big.filled.push(a.filled);
    big.painted.push(a.painted);
    small.push(b.painted);
  }
  console.log(
    `[perf] open 500-song playlist, 30 runs: painted ${show(stats(big.painted))}; ` +
      `first commit (${drawn.first} rows) ${show(stats(big.committed))}; ` +
      `filled frame (${drawn.rows} rows) ${show(stats(big.filled))}`,
  );
  console.log(`[perf] open 1-song playlist: painted ${show(stats(small))}`);
  // the rows really were drawn, windowed
  expect(drawn.rows).toBeGreaterThan(drawn.first);
  expect(drawn.rows).toBeLessThan(100);
  expect(stats(big.painted).max).toBeLessThan(200);
}, 120_000);
