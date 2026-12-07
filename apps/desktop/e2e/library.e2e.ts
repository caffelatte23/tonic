import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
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

async function launch(): Promise<Page> {
  app = await _electron.launch({
    executablePath,
    args: packagedApp ? [] : [appDir],
    env: { ...process.env, TONIC_USER_DATA: userData },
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
  await page.screenshot({ path: join(screenshotDir, `${name}.png`) });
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
