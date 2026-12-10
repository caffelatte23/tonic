import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import { makeFixtureLibrary } from '../scripts/make-fixture-library.ts';
import { importWelcomeFolder } from './welcome.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-welcome-'));
const music = join(work, 'music');
const screenshotDir =
  process.env.TONIC_WELCOME_SCREENSHOT_DIR ?? process.env.SCREENSHOT_DIR;
let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 2, seconds: 1 });
}, 120_000);

async function close() {
  await app?.close();
  app = undefined;
}

afterEach(close);
afterAll(() => rmSync(work, { recursive: true, force: true }));

async function launch(profile: string) {
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: { ...process.env, TONIC_USER_DATA: profile, TONIC_MPV_AO: 'null' },
  });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [folder],
    });
  }, music);
  return app.firstWindow();
}

const variants = [
  { theme: 'dark', label: 'ダーク', width: 1440, height: 900 },
  { theme: 'mono', label: '白黒', width: 1440, height: 900 },
  { theme: 'dark', label: 'ダーク', width: 800, height: 640 },
  { theme: 'mono', label: '白黒', width: 800, height: 640 },
] as const;

async function screenshot(page: Page, name: string) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({
    path: join(screenshotDir, `welcome-${name}.png`),
    scale: 'css',
  });
}

test.each(screenshotDir ? variants : [variants[2]])(
  'a fresh profile chooses a folder, skips phone pairing and imports its songs ($theme $width x $height)',
  async ({ theme, label, width, height }) => {
    const profile = join(work, `${theme}-${width}`);
    if (screenshotDir) {
      const settings = join(work, `settings-${theme}-${width}`);
      const setup = await launch(settings);
      await importWelcomeFolder(setup);
      await setup.getByRole('button', { name: '設定' }).click();
      await setup.getByText(label, { exact: true }).click();
      await setup.locator(`html[data-theme="${theme}"]`).waitFor();
      await close();
      // Carry over the chosen theme into a profile with no library.
      mkdirSync(profile);
      copyFileSync(
        join(settings, 'settings.json'),
        join(profile, 'settings.json'),
      );
    }

    const page = await launch(profile);
    await app!.evaluate(
      ({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(...size);
      },
      [width, height] as const,
    );
    await expect
      .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width, height]);
    const prefix = `${theme}-${width}x${height}`;
    const welcome = page.getByRole('heading', { name: 'Tonic へようこそ' });
    const start = page.getByRole('button', { name: '取り込みを始める' });
    const choose = page.getByRole('button', { name: 'フォルダを追加' });
    await welcome.waitFor();
    expect(await start.isDisabled()).toBe(true);
    await screenshot(page, `${prefix}-1-choose`);

    await choose.click();
    const remove = page.getByRole('button', { name: 'を選択から外す' });
    await remove.click();
    expect(await start.isDisabled()).toBe(true);
    await choose.click();
    await page.getByText(music, { exact: true }).waitFor();
    expect(
      await page.evaluate(async () => (await window.tonic.library()).roots),
    ).toEqual([]);
    expect(await start.isEnabled()).toBe(true);
    expect(
      await start.evaluate((el) => el.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(height);
    const main = page.getByRole('main');
    expect(await main.evaluate((el) => el.scrollWidth)).toBe(
      await main.evaluate((el) => el.clientWidth),
    );
    await screenshot(page, `${prefix}-2-selected`);

    await page.getByRole('button', { name: 'いまつなぐ' }).click();
    const pairing = page.getByRole('dialog', { name: 'スマホをつなぐ' });
    await pairing
      .getByRole('img', { name: 'ペアリング用のQRコード' })
      .waitFor();
    await screenshot(page, `${prefix}-3-pairing`);
    await pairing.getByRole('button', { name: 'あとで' }).click();
    await pairing.waitFor({ state: 'detached' });

    if (screenshotDir) {
      // Keep the genuine progress banner visible long enough to capture a frame.
      await app!.evaluate(({ app }) => {
        const require = process
          .getBuiltinModule('node:module')
          .createRequire(`${app.getAppPath()}/package.json`);
        const watcher: typeof import('@parcel/watcher') = require('@parcel/watcher');
        const subscribe = watcher.subscribe;
        watcher.subscribe = async (...args) => {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          return subscribe(...args);
        };
      });
    }
    await start.click();
    if (screenshotDir) {
      await page.getByRole('progressbar', { name: '曲の取り込み' }).waitFor();
      await screenshot(page, `${prefix}-4-importing`);
    }
    await page.getByText('Song 1', { exact: true }).waitFor();
    await page.getByText('Song 2', { exact: true }).waitFor();
    await screenshot(page, `${prefix}-5-library`);
    expect(await page.evaluate(() => window.tonic.pairedDevices())).toEqual([]);

    await close();
    const reopened = await launch(profile);
    await reopened.getByText('2 曲', { exact: true }).waitFor();
    expect(
      await reopened.getByRole('heading', { name: 'Tonic へようこそ' }).count(),
    ).toBe(0);
  },
);

test('an unavailable folder does not prevent opening the folders that imported', async () => {
  const empty = join(work, 'empty');
  const unavailable = join(work, 'unavailable');
  mkdirSync(empty);
  const page = await launch(join(work, 'partial-import'));
  await app!.evaluate(
    ({ dialog }, folders) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: folders.splice(0, 1),
      });
    },
    [empty, unavailable],
  );
  const choose = page.getByRole('button', { name: 'フォルダを追加' });
  await choose.click();
  await page.getByText(empty, { exact: true }).waitFor();
  await choose.click();
  await page.getByText(unavailable, { exact: true }).waitFor();
  await page.getByRole('button', { name: '取り込みを始める' }).click();
  await page
    .getByRole('alert')
    .getByText(/フォルダがあるか確かめてください/)
    .waitFor();
  await page.getByRole('button', { name: 'ライブラリを開く' }).click();
  await page.getByRole('button', { name: '設定' }).click();
  await page.getByRole('listitem').filter({ hasText: empty }).waitFor();
  expect(
    await page.getByRole('listitem').filter({ hasText: unavailable }).count(),
  ).toBe(0);
});
