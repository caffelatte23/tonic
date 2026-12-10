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
import { importWelcomeFolder } from './welcome.ts';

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
const resize = (width: number, height: number) =>
  app!.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]!.setContentSize(...size);
    },
    [width, height] as const,
  );
const setTheme = async (page: Page, theme: string) => {
  await nav(page).getByRole('button', { name: '設定' }).click();
  await page.getByText(theme, { exact: true }).click();
};
/** Opens 「新しいプレイリスト」 and types the name; the screen starts on a smart one. */
async function startNew(page: Page, name: string) {
  await nav(page)
    .getByRole('button', { name: '新しいプレイリスト', exact: true })
    .click();
  await page.getByRole('textbox', { name: '名前' }).fill(name);
}
const playlistCount = (page: Page) =>
  page.evaluate(async () => (await window.tonic.library()).playlists.length);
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
/** The rule box read as text, its parts joined by spaces. */
const sentence = (page: Page) =>
  page
    .getByRole('group', { name: '条件' })
    .locator(':scope > span, :scope > button')
    .evaluateAll((parts) =>
      parts.map((part) => part.textContent?.trim()).join(' '),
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

test('in a 5,075-song library, a rule edit is painted in under 100 ms', async () => {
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
    for (const t of synthetic.slice(0, 5075)) {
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
  await shoot(page, 'pr09-smart-5k.png');
  await page.getByRole('button', { name: /^件数の上限/ }).click();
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
    `[perf] rule edit (limit field) to painted, 5,075 songs, 20 runs: ${show(stats(painted))}; count changed ${show(stats(counted))}`,
  );
  expect(stats(painted).max).toBeLessThan(100);

  // the new-playlist screen: the same pick as a preview, and nothing saved before 「作成」
  const made = await playlistCount(page);
  await resize(1440, 900);
  await setTheme(page, 'ダーク');
  await startNew(page, '夜更けに');
  await expect.poll(() => songCount(page)).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.getByRole('list', { name: '合う曲の一部' }).locator('li').count(),
    )
    .toBe(5);
  await shoot(page, 'd-05d-dark-1440x900.png');
  await page.getByRole('button', { name: /^件数の上限/ }).click();
  const previewed: number[] = [];
  for (let i = 0; i < 22; i++) {
    const limit = i % 2 === 0 ? '100' : '500';
    const run = await edit(limit);
    expect(run.shown).toMatch(new RegExp(`^${limit} 曲`));
    if (i >= 2) previewed.push(run.painted);
  }
  await page.keyboard.press('Escape');
  console.log(
    `[perf] new-playlist preview, rule edit (limit field) to painted, 5,075 songs, 20 runs: ${show(stats(previewed))}`,
  );
  expect(stats(previewed).max).toBeLessThan(100);
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await page
    .getByRole('heading', { name: '新しいプレイリスト' })
    .waitFor({ state: 'detached' });
  expect(await playlistCount(page)).toBe(made);

  await setTheme(page, '白黒');
  await startNew(page, '夜更けに');
  await shoot(page, 'd-05d-mono-1440x900.png');
  // at the smallest window every control is still reachable, and nothing scrolls sideways
  await resize(800, 640);
  const create = page.getByRole('button', { name: '作成', exact: true });
  await create.scrollIntoViewIfNeeded();
  await shoot(page, 'd-05d-mono-800x640.png');
  expect(
    await page
      .getByRole('main')
      .evaluate((main) => main.scrollWidth <= main.clientWidth),
  ).toBe(true);
  await create.click();
  await nav(page)
    .getByRole('button', { name: '夜更けに', exact: true })
    .waitFor();
  expect(await playlistCount(page)).toBe(made + 1);
  expect(
    await page.evaluate(
      async () => (await window.tonic.syncSelection()).playlists.length,
    ),
  ).toBe(1);
}, 120_000);

test('a smart playlist fills itself from plays, follows a rule change at once, and keeps its rule across a restart', async () => {
  const userData = join(work, 'profile');
  let page = await launch(userData);
  await importWelcomeFolder(page);
  await expect.poll(() => page.locator('tbody tr').count()).toBe(12);

  await startNew(page, '自分の選曲');
  await page.getByRole('radio', { name: '自分で曲を選ぶ' }).click();
  await page.getByRole('button', { name: '作成', exact: true }).click();
  await nav(page)
    .getByRole('button', { name: '自分の選曲', exact: true })
    .waitFor();
  await startNew(page, 'よく聴く');
  await page.getByRole('button', { name: '作成', exact: true }).click();
  const smartButton = nav(page).getByRole('button', {
    name: 'よく聴く',
    exact: true,
  });
  await expect.poll(() => smartButton.count()).toBe(1);
  // a new one picks the songs played at least once: none yet
  expect(await sentence(page)).toBe(
    '再生回数が 1回以上 の曲を、 最近聴いた順 に すべて 並べる 条件を追加',
  );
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
  await page
    .getByRole('menuitem', { name: '自分の選曲', exact: true })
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

  await page.getByRole('button', { name: '条件 1 再生回数が1回以上' }).click();
  await choose(page, '条件 1 の項目', 'ジャンル');
  await choose(page, '条件 1 のジャンル', 'Jazz');
  await page.keyboard.press('Escape');
  await expect.poll(() => songCount(page)).toBe(10);
  await shoot(page, 'pr09-editor-genre.png');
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

  // one value changed in place: the rest of the rule stays as it was
  const before = JSON.parse(stored());
  await page.getByRole('button', { name: '件数の上限 すべて' }).click();
  await page.getByRole('textbox', { name: '件数の上限' }).fill('4');
  await page.keyboard.press('Escape');
  await expect.poll(() => songCount(page)).toBe(4);
  await expect
    .poll(() => JSON.parse(stored()))
    .toEqual({ ...before, limit: 4 });
  const saved = await sentence(page);
  expect(saved).toBe(
    'ジャンルが Jazz の曲を、 最近聴いた順 に 4曲まで 並べる 条件を追加',
  );
  await shoot(page, 'd05c-sentence-edited.png');

  await app!.close();
  page = await launch(userData);
  await nav(page)
    .getByRole('button', { name: 'よく聴く', exact: true })
    .click({ timeout: 10_000 });
  // the saved rule reads back the same after a restart
  await expect.poll(() => sentence(page)).toBe(saved);
  await expect.poll(() => songCount(page)).toBe(4);
  await page.getByRole('button', { name: '条件 1 ジャンルがJazz' }).click();
  expect(
    await page
      .getByRole('combobox', { name: '条件 1 のジャンル' })
      .textContent(),
  ).toContain('Jazz');
  await page.keyboard.press('Escape');

  // two rules joined by a chip; the screen at 1440x900 dark and mono, then at 800x640
  await page.getByRole('button', { name: '条件を追加' }).click();
  await expect
    .poll(() => sentence(page))
    .toBe(
      'ジャンルが Jazz かつ 再生回数が 1回以上 の曲を、 最近聴いた順 に 4曲まで 並べる 条件を追加',
    );
  const size = (width: number, height: number) =>
    app!.evaluate(
      ({ BrowserWindow }, [w, h]) =>
        BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!),
      [width, height],
    );
  await size(1440, 900);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shoot(page, 'd05c-1440-dark.png');
  await page.emulateMedia({ colorScheme: 'light' });
  await shoot(page, 'd05c-1440-mono.png');
  await page.emulateMedia({ colorScheme: 'dark' });
  await size(800, 640);
  await shoot(page, 'd05c-800.png');
  await page.getByRole('button', { name: '条件 2 再生回数が1回以上' }).click();
  // every control of the open rule is inside the window and can be pressed
  for (const control of [
    page.getByRole('combobox', { name: '条件 2 の項目' }),
    page.getByRole('textbox', { name: '条件 2 の回数' }),
    page.getByRole('combobox', { name: '条件 2 の比べ方' }),
    page.getByRole('button', { name: '条件 2 を外す' }),
  ]) {
    const box = (await control.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(800);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  }
  await shoot(page, 'd05c-800-rule-open.png');
  await choose(page, '条件 2 の比べ方', '回以下');
  await expect
    .poll(() => sentence(page))
    .toContain('かつ 再生回数が 1回以下 の曲を');
  await page.getByRole('button', { name: '条件 2 を外す' }).click();
  await expect
    .poll(() => JSON.parse(stored()).rules)
    .toEqual([{ field: 'genre', op: 'is', value: 'Jazz' }]);
}, 90_000);
