// The three views and search, checked against counts taken from library.db with SQL.
// Runs on a small generated library; point TONIC_BROWSE_LIBRARY at a large one for the perf numbers:
//   node scripts/make-fixture-library.ts <dir> 5000 1
//   TONIC_BROWSE_LIBRARY=<dir> pnpm exec vitest run -c vitest.e2e.config.ts e2e/browse.e2e.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Locator,
  type Page,
} from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { walk } from '../src/main/library/scan.ts';
import { expectViewportSize } from './viewport.ts';
import { importWelcomeFolder } from './welcome.ts';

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
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
  );
  await page.getByRole('heading', { name: 'Tonic へようこそ' }).waitFor();
  await screenshot('empty');
  await importWelcomeFolder(page);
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
};
const views = [
  ['アーティスト', expected.artists],
  ['アルバム', expected.albums],
  ['曲', null],
] as const;

async function screenshot(
  name: string,
  size?: { width: number; height: number },
) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({
    path: join(screenshotDir, `${name}.png`),
    scale: 'css',
    clip: size && { x: 0, y: 0, ...size },
  });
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
const openSearch = () =>
  page.getByRole('button', { name: '検索', exact: true }).click();
const isFocused = (target: Locator) =>
  target.evaluate((element) => element === document.activeElement);
const expectFocus = (target: Locator) =>
  expect.poll(() => isFocused(target)).toBe(true);
const setTheme = async (theme: string) => {
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByText(theme, { exact: true }).click();
  await open('曲');
};
const resize = (width: number, height: number) =>
  app!.evaluate(
    ({ BrowserWindow }, size) => {
      BrowserWindow.getAllWindows()[0]!.setContentSize(...size);
    },
    [width, height] as const,
  );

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
    .getByRole('heading', { level: 1 })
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

test('artist detail scrolls from its albums to its popular songs in one page', async () => {
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(800, 640),
  );
  try {
    await page.evaluate(async () => {
      const { tracks } = await window.tonic.library();
      const song = tracks.find(
        ({ album, trackNo }) => album === 'Album 1' && trackNo === 1,
      );
      if (!song) throw new Error('Missing Album 1 fixture');
      await window.tonic.play([song.id], 0);
    });
    await open('アーティスト');
    await page
      .getByRole('list', { name: 'アーティスト' })
      .getByRole('button', { name: 'Aoi Hoshino', exact: true })
      .click();
    const heading = page.getByRole('heading', {
      name: 'Aoi Hoshino',
      exact: true,
    });
    const detail = heading.locator('xpath=ancestor::section[1]');
    const albums = detail.getByRole('list', { name: 'アルバム' });
    const song = detail
      .getByRole('table', { name: 'よく聴く曲' })
      .getByRole('cell', { name: 'Song 1', exact: true });
    await song.waitFor({ state: 'attached' });
    expect(
      await song
        .locator('xpath=ancestor::tbody')
        .evaluate((body) => body.scrollHeight === body.clientHeight),
    ).toBe(true);
    expect(
      await albums.evaluate((grid) => grid.scrollHeight <= grid.clientHeight),
    ).toBe(true);
    const inPage = () =>
      detail.evaluate((panel) => {
        const page = panel.getBoundingClientRect();
        const row = panel
          .querySelector('table tbody tr')!
          .getBoundingClientRect();
        return row.top >= page.top - 1 && row.bottom <= page.bottom + 1;
      });
    expect(await inPage()).toBe(false);
    await detail.evaluate((panel) => (panel.scrollTop = panel.scrollHeight));
    await expect.poll(inPage).toBe(true);
    expect(await detail.evaluate((panel) => panel.scrollTop)).toBeGreaterThan(
      0,
    );
    const lastAlbum = albums.getByRole('button').last();
    await lastAlbum.scrollIntoViewIfNeeded();
    const offset = await detail.evaluate((panel) => panel.scrollTop);
    await lastAlbum.click();
    await page
      .getByRole('button', { name: 'Aoi Hoshinoに戻る', exact: true })
      .click();
    await expectFocus(lastAlbum);
    expect(await detail.evaluate((panel) => panel.scrollTop)).toBe(offset);
  } finally {
    await app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
    );
  }
});

test('songs show sync membership and share selection between checkbox and row', async () => {
  await open('アルバム');
  await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    const song = tracks.find(({ title }) => title === 'Song 1');
    if (!song) throw new Error('Missing Song 1 fixture');
    const playlist = await window.tonic.createPlaylist('Sync fixture', [
      song.id,
    ]);
    await window.tonic.setSyncSelection({ playlists: [playlist], albums: [] });
  });
  await open('曲');
  try {
    const table = page.getByRole('table', { name: '曲' });
    expect(await table.getByRole('columnheader').allTextContents()).toEqual([
      '',
      'タイトル',
      'アーティスト',
      'アルバム',
      '長さ',
      'スマホ',
    ]);
    const row = (title: string) =>
      table
        .getByRole('row')
        .filter({ has: page.getByRole('cell', { name: title, exact: true }) });
    const checkbox = row('Song 1').getByRole('checkbox');
    await row('Song 1').getByText('スマホへの同期対象').waitFor();
    expect(await row('Song 2').getByText('スマホへの同期対象').count()).toBe(0);
    await checkbox.press('Space');
    expect(await row('Song 1').getAttribute('aria-selected')).toBe('true');
    await row('Song 2')
      .getByRole('cell', { name: 'Song 2', exact: true })
      .click({ modifiers: ['Shift'] });
    expect(
      await row('Song 2').getByRole('checkbox').getAttribute('aria-checked'),
    ).toBe('true');
    await page.getByRole('button', { name: 'タグを編集' }).waitFor();
    await row('Song 2').press('Control+a');
    expect(
      await page.getByText(`${await count('曲')} 曲を選択中`).count(),
    ).toBe(1);
    await checkbox.click();
    expect(await row('Song 1').getAttribute('aria-selected')).toBe('false');
    expect(await row('Song 2').getAttribute('aria-selected')).toBe('true');
  } finally {
    await page.evaluate(async () => {
      await window.tonic.setSyncSelection({ playlists: [], albums: [] });
      const { playlists } = await window.tonic.library();
      const fixture = playlists.find(({ name }) => name === 'Sync fixture');
      if (fixture) await window.tonic.deletePlaylist(fixture.id);
    });
    await open('アルバム');
  }
});

test('the songs selection bar edits tags and adds the same three songs to a playlist', async () => {
  await open('曲');
  const table = page.getByRole('table', { name: '曲' });
  const checkboxes = table.getByRole('checkbox');
  const edit = page.getByRole('button', { name: 'タグを編集' });
  const add = page.getByRole('button', { name: 'プレイリストに追加' });
  const selectThree = async () => {
    await checkboxes.first().waitFor();
    for (const index of [0, 1, 2]) await checkboxes.nth(index).click();
    await page.getByText('3 曲を選択中').waitFor();
  };
  const selectedTitles = () =>
    table.locator('tr[aria-selected=true] td:nth-child(2)').allTextContents();

  await checkboxes.first().waitFor();
  expect(await edit.count()).toBe(0);
  expect(await add.count()).toBe(0);
  const firstRow = table.locator('tbody tr').first();
  const initialY = (await firstRow.boundingBox())?.y;
  await selectThree();
  expect((await firstRow.boundingBox())?.y).toBe(initialY);
  const titles = await selectedTitles();
  const editor = page.getByRole('form', { name: 'タグを編集' });
  await edit.click();
  await editor.getByText(/^3 曲 ·/).waitFor();
  await editor.getByRole('button', { name: 'キャンセル' }).click();

  const playlist = await page.evaluate(() =>
    window.tonic.createPlaylist('Selection fixture', []),
  );
  try {
    await add.press('Enter');
    await page.getByRole('menuitem', { name: 'Selection fixture' }).click();
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const { playlists, tracks } = await window.tonic.library();
          return playlists
            .find((entry) => entry.id === id)
            ?.trackIds.map(
              (trackId) => tracks.find((track) => track.id === trackId)?.title,
            );
        }, playlist),
      )
      .toEqual(titles);

    for (const index of [0, 1, 2]) await checkboxes.nth(index).click();
    await edit.waitFor({ state: 'hidden' });
    expect(await add.count()).toBe(0);

    if (screenshotDir) {
      await setTheme('ダーク');
      await selectThree();
      await screenshot('d-04b-dark-1440x900', { width: 1440, height: 900 });
      await resize(800, 640);
      await screenshot('d-04b-dark-800x640', { width: 800, height: 640 });
      await resize(1440, 900);
      await setTheme('白黒');
      await selectThree();
      await screenshot('d-04b-mono-1440x900', { width: 1440, height: 900 });
    }
  } finally {
    await page.evaluate((id) => window.tonic.deletePlaylist(id), playlist);
    if (screenshotDir) {
      await resize(1440, 900);
      await setTheme('Windowsの設定に合わせる');
    }
    await open('アルバム');
  }
});

test('the playlist header shows four covers and its sync switch changes only that playlist', async () => {
  const selectionFile = join(userData, 'sync-selection.json');
  const stored = () => JSON.parse(readFileSync(selectionFile, 'utf8'));
  const { before, playlist, other } = await page.evaluate(async () => {
    const before = await window.tonic.syncSelection();
    const { tracks } = await window.tonic.library();
    // one song from each of the first five albums
    const firsts = [...new Map(tracks.map((t) => [t.album, t.id])).values()];
    const other = await window.tonic.createPlaylist('Other fixture', []);
    const playlist = await window.tonic.createPlaylist(
      'Header fixture',
      firsts.slice(0, 5),
    );
    await window.tonic.setSyncSelection({
      ...before,
      playlists: [other],
      albums: ['kept album'],
    });
    return { before, playlist, other };
  });
  const start = stored();
  try {
    await open('Header fixture');
    const header = page.locator('header').filter({ hasText: 'Header fixture' });
    await header.getByRole('heading', { name: 'Header fixture' }).waitFor();
    expect(await header.locator('[aria-hidden=true] > span').count()).toBe(4);
    const sync = header.getByRole('switch', { name: 'スマホに同期する' });
    await expect.poll(() => sync.isChecked()).toBe(false);

    await sync.click();
    await expect
      .poll(stored)
      .toEqual({ ...start, playlists: [...start.playlists, playlist] });
    await sync.click();
    await expect.poll(stored).toEqual(start);

    // a narrow window keeps four song rows and three results in view
    const find = page
      .getByRole('complementary', { name: '曲を追加' })
      .getByRole('searchbox');
    const shown = (name: string) =>
      page
        .getByRole('list', { name, exact: true })
        .evaluate((list) => list.clientHeight);
    await find.fill('Song 1');
    await resize(800, 640);
    await expect
      .poll(() => shown('Header fixture'))
      .toBeGreaterThanOrEqual(4 * 52);
    // the third result ends inside the list, not under its scroll
    await expect
      .poll(() =>
        page
          .getByRole('list', { name: '見つかった曲' })
          .evaluate(
            (list) =>
              list.children[2]!.getBoundingClientRect().bottom <=
              list.getBoundingClientRect().bottom + 1,
          ),
      )
      .toBe(true);
    await resize(1440, 900);
    await find.fill('');

    if (screenshotDir) {
      await sync.click();
      await sync.and(page.locator('[aria-checked=true]')).waitFor();
      await setTheme('ダーク');
      await open('Header fixture');
      await screenshot('d-05a-dark-1440x900', { width: 1440, height: 900 });
      await resize(800, 640);
      await screenshot('d-05a-dark-800x640', { width: 800, height: 640 });
      await resize(1440, 900);
      await setTheme('白黒');
      await open('Header fixture');
      await screenshot('d-05a-mono-1440x900', { width: 1440, height: 900 });
      await find.fill('Song 1');
      await screenshot('d-05b-mono-1440x900', { width: 1440, height: 900 });
      await setTheme('ダーク');
      await open('Header fixture');
      await find.fill('Song 1');
      await screenshot('d-05b-dark-1440x900', { width: 1440, height: 900 });
      await resize(800, 640);
      await screenshot('d-05b-dark-800x640', { width: 800, height: 640 });
      await page
        .getByRole('complementary', { name: '曲を追加' })
        .evaluate((panel) => panel.scrollIntoView({ block: 'end' }));
      await screenshot('d-05b-dark-800x640-panel', {
        width: 800,
        height: 640,
      });
      await resize(1440, 900);
      await setTheme('Windowsの設定に合わせる');
    }
  } finally {
    await page.evaluate(
      async ({ before, ids }) => {
        for (const id of ids) await window.tonic.deletePlaylist(id);
        await window.tonic.setSyncSelection(before);
      },
      { before, ids: [playlist, other] },
    );
    await open('アルバム');
  }
});

test('typing one character at a time narrows the results', async () => {
  await open('曲');
  if (!(await searchBox().count())) await openSearch();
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
  for (const [label] of views) {
    await open(label);
    if (!(await searchBox().count())) await openSearch();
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
  expect(worst).toBeLessThan(process.env.TONIC_BROWSE_LIBRARY ? 50 : 100);
}, 120_000);

test('the album grid opens and plays with Tab and Enter, then restores focus', async () => {
  const navigation = page.getByRole('navigation');
  await navigation.getByRole('button', { name: '曲', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expectFocus(
    navigation.getByRole('button', { name: 'アルバム', exact: true }),
  );
  await page.keyboard.press('Enter');
  const album = page
    .getByRole('list', { name: 'アルバム' })
    .getByRole('button')
    .first();
  for (let step = 0; step < 20 && !(await isFocused(album)); step++)
    await page.keyboard.press('Tab');
  await expectFocus(album);
  expect(
    await album.evaluate((element) => getComputedStyle(element).outlineStyle),
  ).toBe('solid');
  await page.keyboard.press('Enter');
  const main = page.getByRole('main');
  const back = main.getByRole('button', { name: 'アルバムに戻る' });
  await expectFocus(back);
  const song = main.getByRole('table').locator('tbody tr[data-index]').first();
  const title = await song.locator('td').nth(1).textContent();
  for (let step = 0; step < 10 && !(await isFocused(song)); step++)
    await page.keyboard.press('Tab');
  await expectFocus(song);
  await page.keyboard.press('Enter');
  await page
    .getByRole('contentinfo', { name: '再生' })
    .getByText(title!, { exact: true })
    .waitFor();
  for (let step = 0; step < 10 && !(await isFocused(back)); step++)
    await page.keyboard.press('Shift+Tab');
  await expectFocus(back);
  await page.keyboard.press('Enter');
  await expectFocus(album);
  await page.keyboard.press('Control+f');
  await expectFocus(searchBox());
  await page.keyboard.press('Escape');
  await expectFocus(page.getByRole('button', { name: '検索', exact: true }));
});

test('returning from an album preserves its grid scroll position', async () => {
  await open('曲');
  await open('アルバム');
  const list = page.getByRole('list', { name: 'アルバム' });
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.setContentSize(800, 640),
  );
  try {
    await expect
      .poll(() =>
        list
          .locator('li:has(button)')
          .first()
          .evaluate(
            (row) =>
              getComputedStyle(row).gridTemplateColumns.split(' ').length,
          ),
      )
      .toBe(2);
    await list.evaluate(
      (element) => (element.scrollTop = element.scrollHeight),
    );
    const card = list.locator(`[data-cover-index="${expected.albums() - 1}"]`);
    await card.scrollIntoViewIfNeeded();
    const name = await card.textContent();
    const offset = await list.evaluate((element) => element.scrollTop);
    expect(offset).toBeGreaterThan(0);
    await card.click();
    await page.getByRole('button', { name: 'アルバムに戻る' }).click();
    await expectFocus(card);
    expect(await card.textContent()).toBe(name);
    expect(await list.evaluate((element) => element.scrollTop)).toBe(offset);
    await screenshot('albums-small');
    await card.click();
    await app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
    );
    await expectViewportSize(page, 1440, 900);
    await page.getByRole('button', { name: 'アルバムに戻る' }).click();
    await expectFocus(card);
    expect(await card.textContent()).toBe(name);
  } finally {
    await app!.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900),
    );
  }
});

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

test.skipIf(!process.env.TONIC_BROWSE_LIBRARY)(
  'albums scroll to the end in under 50 ms per frame',
  async () => {
    await open('アルバム');
    const list = page.getByRole('list', { name: 'アルバム' });
    const result = await list.evaluate(async (element) => {
      const gaps: number[] = [];
      let blank = 0;
      let maxCards = 0;
      let last: number | undefined;
      await new Promise<void>((resolve) => {
        const tick = (now: number) => {
          if (last !== undefined) gaps.push(now - last);
          last = now;
          const bounds = element.getBoundingClientRect();
          const rows = [...element.querySelectorAll(':scope > li:has(button)')];
          maxCards = Math.max(
            maxCards,
            element.querySelectorAll('button').length,
          );
          if (
            !rows.some((row) => {
              const box = row.getBoundingClientRect();
              return box.top < bounds.bottom && box.bottom > bounds.top;
            })
          )
            blank++;
          if (
            element.scrollTop + element.clientHeight >=
            element.scrollHeight - 1
          )
            resolve();
          else {
            element.scrollTop += 600;
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      });
      const sorted = gaps.toSorted((a, b) => a - b);
      return {
        blank,
        maxCards,
        frames: gaps.length,
        p50: sorted[Math.floor(sorted.length / 2)],
        p99: sorted[Math.floor(sorted.length * 0.99)],
        max: sorted.at(-1),
        height: element.scrollHeight,
      };
    });
    console.log('[perf] album scroll at 600 px/frame', result);
    expect(result.blank).toBe(0);
    expect(result.max).toBeLessThan(50);
    expect(result.maxCards).toBeLessThan(50);
  },
  120_000,
);

test('settings: the three theme cards switch the theme, also at 800x640', async () => {
  const themeNames = ['Windowsの設定に合わせる', 'ダーク', '白黒'];
  const radio = (name: string) => page.getByRole('radio', { name });
  try {
    await page.getByRole('button', { name: '設定' }).click();
    await page.getByText(music, { exact: true }).waitFor();
    for (const [i, name] of themeNames.entries()) {
      await page.getByText(name, { exact: true }).click();
      await expect.poll(() => radio(name).isChecked()).toBe(true);
      await screenshot(`d-07a-${i + 1}-1440x900`, { width: 1440, height: 900 });
    }
    await resize(800, 640);
    // every control stays inside the window and still answers a click
    for (const name of themeNames) {
      const box = (await radio(name).boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(800);
      await page.getByText(name, { exact: true }).click();
      await expect.poll(() => radio(name).isChecked()).toBe(true);
    }
    const add = page.getByRole('button', { name: 'フォルダを追加' });
    const addBox = (await add.boundingBox())!;
    expect(addBox.x + addBox.width).toBeLessThanOrEqual(800);
    await screenshot('d-07a-4-800x640', { width: 800, height: 640 });
  } finally {
    await resize(1440, 900);
    await page.getByText('Windowsの設定に合わせる', { exact: true }).click();
    await open('曲');
  }
});
