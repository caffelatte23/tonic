import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
} from 'node:fs';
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

const appDir = join(import.meta.dirname, '..');
const packagedApp = process.env.TONIC_E2E_EXECUTABLE;
const executablePath =
  packagedApp ?? (createRequire(import.meta.url)('electron') as string);
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-library-'));
const userData = join(work, 'profile');
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;
let spare = '';

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 12, seconds: 3 });
  [spare = ''] = await makeFixtureLibrary(join(work, 'spare'), {
    count: 1,
    seconds: 3,
    from: 103,
  });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

async function launch(profile = userData): Promise<Page> {
  app = await _electron.launch({
    executablePath,
    args: packagedApp ? [] : [appDir],
    env: { ...process.env, TONIC_USER_DATA: profile },
  });
  // the folder dialog is native; answer it from the main process instead
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, music);
  return app.firstWindow();
}

const songCount = (page: Page) => page.getByText(/^\d+ 曲$/).textContent();

function dbCounts() {
  const db = new Database(join(userData, 'library.db'), { readonly: true });
  try {
    return db
      .prepare(
        `select count(*) as rows, count(*) filter (where removedAt is null) as live,
          count(*) filter (where removedAt is null and hash is null) as unhashed from tracks`,
      )
      .get() as { rows: number; live: number; unhashed: number };
  } finally {
    db.close();
  }
}

async function screenshot(page: Page, name: string) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({
    path: join(screenshotDir, `${name}.png`),
    scale: 'css',
  });
}

test('picking a folder lists every song, and the list follows the folder', async () => {
  const page = await launch();
  await page.getByText('まだ曲がありません').waitFor();
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await expect.poll(() => songCount(page)).toBe('12 曲');
  await expect.poll(() => page.locator('tbody tr').count()).toBe(12);
  await screenshot(page, 'library-12');

  const copied = join(music, 'Incoming', 'new song.flac');
  mkdirSync(join(music, 'Incoming'));
  const started = performance.now();
  copyFileSync(spare, copied);
  await expect.poll(() => songCount(page), { timeout: 5000 }).toBe('13 曲');
  console.log(
    `[e2e] copied file listed after ${Math.round(performance.now() - started)} ms`,
  );
  await expect(page.getByText('Song 104').count()).resolves.toBe(1);

  const moved = join(music, 'moved song.flac');
  const relocating = performance.now();
  renameSync(copied, moved);
  await expect
    .poll(() => trackPath(), { timeout: 5000 })
    .toBe('moved song.flac');
  expect(await songCount(page)).toBe('13 曲');
  console.log(
    `[e2e] moved file indexed after ${Math.round(performance.now() - relocating)} ms`,
  );

  const deleted = performance.now();
  unlinkSync(moved);
  await expect.poll(() => songCount(page), { timeout: 5000 }).toBe('12 曲');
  console.log(
    `[e2e] deleted file gone after ${Math.round(performance.now() - deleted)} ms`,
  );
  await expect.poll(() => dbCounts().unhashed, { timeout: 10_000 }).toBe(0);
});

function trackPath() {
  const db = new Database(join(userData, 'library.db'), { readonly: true });
  try {
    return db
      .prepare(
        "select relPath from tracks where title = 'Song 104' and removedAt is null",
      )
      .pluck()
      .get();
  } finally {
    db.close();
  }
}

test('a restart lists the same songs once', async () => {
  const page = await launch();
  await expect.poll(() => songCount(page)).toBe('12 曲');
  await expect.poll(() => page.locator('tbody tr').count()).toBe(12);
  // 12 songs plus the tombstone of the deleted one
  expect(dbCounts()).toEqual({ rows: 13, live: 12, unhashed: 0 });
  await screenshot(page, 'library-after-restart');
});

test('removing the folder leaves its files as they were; adding it again brings the songs back', async () => {
  const files = () =>
    readdirSync(music, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [path, readFileSync(path).toString('base64')];
      })
      .toSorted(([a], [b]) => a!.localeCompare(b!));
  const sizes = [
    [1440, 900],
    [800, 640],
  ] as const;
  const resize = (width: number, height: number) =>
    app!.evaluate(
      ({ BrowserWindow }, [w, h]) =>
        BrowserWindow.getAllWindows()[0]!.setContentSize(w, h),
      [width, height] as const,
    );
  const page = await launch();
  await expect.poll(() => songCount(page)).toBe('12 曲');
  const before = files();
  expect(before).toHaveLength(12);
  await page.getByRole('button', { name: '設定' }).click();
  const folder = page.getByRole('listitem').filter({ hasText: music });
  await folder.waitFor();
  for (const [width, height] of sizes) {
    await resize(width, height);
    await screenshot(page, `remove-folder-list-${width}x${height}`);
  }
  await folder.getByRole('button', { name: '外す' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByText('プレイリストからも消え').waitFor();
  await dialog.getByText('スマホからも消えます').waitFor();
  for (const [width, height] of sizes) {
    await resize(width, height);
    await screenshot(page, `remove-folder-confirm-${width}x${height}`);
  }
  await dialog.getByRole('button', { name: '外す' }).click();
  await folder.waitFor({ state: 'detached' });
  expect(dbCounts()).toEqual({ rows: 13, live: 0, unhashed: 0 });
  expect(files()).toEqual(before);

  expect(await page.evaluate(() => window.tonic.addFolder())).toBeNull();
  await folder.waitFor();
  expect(dbCounts()).toEqual({ rows: 13, live: 12, unhashed: 0 });
  expect(files()).toEqual(before);
});

test('checking the watched folder shows the import banner and updates the last checked time', async () => {
  const page = await launch(mkdtempSync(join(work, 'check-profile-')));
  // Simulate a missed filesystem notification while keeping the physical file and scan real.
  await app!.evaluate(({ app }, folder) => {
    const require = process
      .getBuiltinModule('node:module')
      .createRequire(`${app.getAppPath()}/package.json`);
    const watcher: typeof import('@parcel/watcher') = require('@parcel/watcher');
    const subscribe = watcher.subscribe;
    watcher.subscribe = (path, listener, options) =>
      subscribe(path, path === folder ? () => {} : listener, options);
  }, music);
  await page.getByText('まだ曲がありません').waitFor();
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  const check = page.getByRole('button', { name: '今すぐ確かめる' });
  await check.click();
  const time = page.locator('time');
  await time.waitFor();
  const before = await time.textContent();
  // The import from adding the folder must be over, so the progress seen below is the check's own.
  await page
    .getByText('新しい曲を取り込んでいます')
    .waitFor({ state: 'detached' });

  // The screen shows minutes, so cross a minute boundary without waiting for the clock.
  await app!.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 60_000;
  });
  // Watch the progress the banner draws from: a one-song import can end before React paints it.
  await page.evaluate(() => {
    const stop = window.tonic.onImportProgress((progress) => {
      if (!progress) return;
      document.body.dataset.importBannerSeen = 'true';
      queueMicrotask(stop);
    });
  });
  const copied = join(music, 'check now.flac');
  copyFileSync(spare, copied);
  try {
    await check.click();
    await expect.poll(() => time.textContent()).not.toBe(before);
    expect(await page.locator('[data-import-banner-seen]').count()).toBe(1);
    await page.getByRole('button', { name: '曲', exact: true }).click();
    await expect.poll(() => songCount(page)).toBe('13 曲');
    await page.getByRole('button', { name: '設定' }).click();
  } finally {
    unlinkSync(copied);
  }

  for (const [label, theme, width, height] of [
    ['ダーク', 'dark', 1440, 900],
    ['白黒', 'mono', 1440, 900],
    ['ダーク', 'dark', 800, 640],
  ] as const) {
    await page.getByText(label, { exact: true }).click();
    await page.locator(`html[data-theme="${theme}"]`).waitFor();
    await app!.evaluate(
      ({ BrowserWindow }, [w, h]) =>
        BrowserWindow.getAllWindows()[0]!.setContentSize(w, h),
      [width, height] as const,
    );
    await expect
      .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width, height]);
    expect(
      await check.evaluate((el) => el.getBoundingClientRect().right),
    ).toBeLessThanOrEqual(width);
    await screenshot(page, `check-folders-${theme}-${width}x${height}`);
  }
});

test('a deleted root leaves the library intact and the app idle', async () => {
  const page = await launch();
  expect(await page.evaluate(() => window.tonic.addFolder())).toBeNull();
  await expect.poll(() => songCount(page)).toBe('12 曲');
  rmSync(music, { recursive: true });
  const cpuMs = await app?.evaluate(async () => {
    const started = process.cpuUsage();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const { user, system } = process.cpuUsage(started);
    return (user + system) / 1000;
  });
  console.log(
    `[e2e] main-process CPU after root deletion: ${cpuMs} ms over 1500 ms`,
  );
  expect(cpuMs).toBeLessThan(750);
  expect(await songCount(page)).toBe('12 曲');
  expect(dbCounts()).toEqual({ rows: 13, live: 12, unhashed: 0 });
});
