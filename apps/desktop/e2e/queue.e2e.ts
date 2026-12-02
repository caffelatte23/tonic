import { execFileSync } from 'node:child_process';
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

// Ten 3 s songs of one album: half of each (the play threshold) passes in 1.5 s, so the real rule runs.
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-queue-'));
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;
let userData = '';
let profiles = 0;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 10, seconds: 3 });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

/** Starts the app on a fresh profile with the album added. */
async function launch(): Promise<Page> {
  userData = join(work, `profile-${++profiles}`);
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
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => page.locator('tbody tr').count()).toBe(10);
  return page;
}

type Event = { title: string; kind: 'play' | 'skip'; at: number };
/** play_events as the app wrote them, oldest first. */
function events(): Event[] {
  const db = new Database(join(userData, 'library.db'), { readonly: true });
  try {
    return db
      .prepare(
        'select t.title, e.kind, e.at from play_events e join tracks t on t.id = e.trackId order by e.at',
      )
      .all() as Event[];
  } finally {
    db.close();
  }
}

const bar = (page: Page) => page.getByRole('contentinfo', { name: '再生' });
const playing = (page: Page) =>
  bar(page)
    .locator('p')
    .first()
    .textContent()
    .then((text) => text ?? '');
const songRow = (page: Page, title: string) =>
  page.locator('tbody tr', {
    has: page.getByRole('cell', { name: title, exact: true }),
  });
const queueTitles = (page: Page) =>
  page
    .getByRole('list', { name: '再生順' })
    .locator('li')
    .evaluateAll((rows) =>
      rows.map((row) => row.querySelector('p')?.textContent ?? ''),
    );

test('shuffle an album and let it play through: each song plays exactly once', async () => {
  const page = await launch();
  await bar(page).getByRole('button', { name: 'シャッフル' }).click();
  await expect
    .poll(() =>
      bar(page)
        .getByRole('button', { name: 'シャッフル' })
        .getAttribute('aria-pressed'),
    )
    .toBe('true');
  await songRow(page, 'Song 1').dblclick();

  await expect
    .poll(() => events().length, { timeout: 60_000, interval: 500 })
    .toBe(10);
  // the last song plays out; nothing more is recorded after it
  await page.waitForTimeout(2500);
  const played = events();
  console.log(
    `[queue] shuffled play order: ${played.map((e) => e.title).join(', ')}`,
  );
  expect(played.every((e) => e.kind === 'play')).toBe(true);
  const titles = played.map((e) => e.title);
  expect(titles[0]).toBe('Song 1');
  expect(titles.toSorted()).toEqual(
    Array.from({ length: 10 }, (_, i) => `Song ${i + 1}`).toSorted(),
  );
  expect(titles).not.toEqual(
    Array.from({ length: 10 }, (_, i) => `Song ${i + 1}`),
  );
}, 90_000);

/** Presses a real media key through Windows, as the keyboard would. */
function pressMediaKey(vk: number) {
  execFileSync('powershell', [
    '-NoProfile',
    '-Command',
    `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class Keys { [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); }'; [Keys]::keybd_event(${vk}, 0, 1, [UIntPtr]::Zero); [Keys]::keybd_event(${vk}, 0, 3, [UIntPtr]::Zero)`,
  ]);
}

test('the media keys move to the next song and pause, with the app in the background', async () => {
  const page = await launch();
  // repeat one keeps Song 1 looping, so only the key can move on
  await bar(page).getByRole('button', { name: 'リピート：オフ' }).click();
  await bar(page).getByRole('button', { name: 'リピート：すべて' }).click();
  await songRow(page, 'Song 1').dblclick();
  await expect.poll(() => playing(page)).toBe('Song 1');
  // each loop of repeat one is a play of its own: the second loop passes its half at 4.5 s
  await expect
    .poll(
      () =>
        events().filter((e) => e.title === 'Song 1' && e.kind === 'play')
          .length,
      { timeout: 8000, interval: 200 },
    )
    .toBe(2);
  expect(await playing(page)).toBe('Song 1');
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await bar(page).screenshot({ path: join(screenshotDir, 'pr06-bar.png') });
  }

  // nothing in the app has the focus: a minimized window still gets the global shortcut
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.minimize(),
  );
  pressMediaKey(0xb0); // VK_MEDIA_NEXT_TRACK
  await expect.poll(() => playing(page), { timeout: 3000 }).toBe('Song 2');
  pressMediaKey(0xb3); // VK_MEDIA_PLAY_PAUSE
  await expect
    .poll(() => bar(page).getByRole('button', { name: '再生' }).count())
    .toBe(1);
}, 60_000);

test('a song heard past half counts once in the list; next before that is a skip and counts nothing', async () => {
  const page = await launch();
  const count = (title: string) =>
    songRow(page, title).locator('td').nth(4).textContent();

  await songRow(page, 'Song 3').dblclick();
  await expect
    .poll(() => bar(page).getByRole('button', { name: '一時停止' }).count())
    .toBe(1);
  await bar(page).getByRole('button', { name: '次の曲' }).click();
  await expect.poll(() => playing(page)).toBe('Song 4');

  await expect.poll(() => count('Song 4'), { timeout: 5000 }).toBe('1');
  await bar(page).getByRole('button', { name: '一時停止' }).click();
  expect(await count('Song 3')).toBe('');
  const recorded = events();
  expect(recorded.filter((e) => e.title === 'Song 3')).toMatchObject([
    { kind: 'skip' },
  ]);
  expect(recorded.filter((e) => e.title === 'Song 4')).toMatchObject([
    { kind: 'play' },
  ]);
  // and the day it was last played
  expect(
    await songRow(page, 'Song 4').locator('td').nth(5).textContent(),
  ).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, 'pr06-song-list.png') });
  }
}, 60_000);

test('reorder the queue and play next from the list: the moved songs play next, gapless', async () => {
  const page = await launch();
  await songRow(page, 'Song 1').dblclick();
  await expect.poll(() => playing(page)).toBe('Song 1');
  await bar(page).getByRole('button', { name: '一時停止' }).click();
  await bar(page).getByRole('button', { name: 'キュー' }).click();
  await expect
    .poll(() => queueTitles(page))
    .toEqual(Array.from({ length: 10 }, (_, i) => `Song ${i + 1}`));

  // drag Song 7 onto Song 2: it goes right after the current song
  const row = (title: string) =>
    page
      .getByRole('list', { name: '再生順' })
      .locator('li', { has: page.getByText(title, { exact: true }) });
  await row('Song 7').dragTo(row('Song 2'));
  await expect
    .poll(() => queueTitles(page))
    .toEqual([
      'Song 1',
      'Song 7',
      'Song 2',
      'Song 3',
      'Song 4',
      'Song 5',
      'Song 6',
      'Song 8',
      'Song 9',
      'Song 10',
    ]);
  // and with the keyboard: Song 3 one up
  await page
    .getByRole('button', { name: 'Song 3 を移動' })
    .press('Alt+ArrowUp');
  await expect
    .poll(() => queueTitles(page).then((titles) => titles.slice(0, 4)))
    .toEqual(['Song 1', 'Song 7', 'Song 3', 'Song 2']);
  await page.getByRole('button', { name: 'Song 10 をキューから外す' }).click();
  await expect.poll(() => queueTitles(page).then((t) => t.length)).toBe(9);

  await songRow(page, 'Song 9').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '次に再生' }).click();
  await expect
    .poll(() => queueTitles(page).then((titles) => titles.slice(0, 4)))
    .toEqual(['Song 1', 'Song 9', 'Song 7', 'Song 3']);
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, 'pr06-queue.png') });
  }

  await bar(page).getByRole('button', { name: '再生' }).click();
  const order: string[] = [];
  await expect
    .poll(
      async () => {
        const now = await playing(page);
        if (order.at(-1) !== now) order.push(now);
        return order.length;
      },
      { timeout: 15_000, interval: 100 },
    )
    .toBeGreaterThanOrEqual(4);
  expect(order.slice(0, 4)).toEqual(['Song 1', 'Song 9', 'Song 7', 'Song 3']);
}, 60_000);
