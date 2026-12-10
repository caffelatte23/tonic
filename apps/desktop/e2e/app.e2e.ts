import { createSocket } from 'node:dgram';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';

import { parsePairingOffer, pcHost, type PairResponse } from '@tonic/core/sync';
import { themes, type ThemeName } from '@tonic/tokens';
import multicastDns from 'multicast-dns';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, expect, test } from 'vitest';

import { importWelcomeFolder } from './welcome.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
// one profile for the whole file: the tests run in order and each restart reads what the last one saved
const userData = mkdtempSync(join(tmpdir(), 'tonic-e2e-'));
const screenshotDir = process.env.SCREENSHOT_DIR;
const startupMs: number[] = [];

let app: ElectronApplication | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(() => {
  rmSync(userData, { recursive: true, force: true });
  console.log(`[e2e] launch to window visible: ${startupMs.join(', ')} ms`);
});

async function launch(): Promise<Page> {
  const started = performance.now();
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: { ...process.env, TONIC_USER_DATA: userData },
  });
  const page = await app.firstWindow();
  const electronApp = app;
  await expect
    .poll(
      () =>
        electronApp.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().some((w) => w.isVisible()),
        ),
      { interval: 5, timeout: 5000 },
    )
    .toBe(true);
  const ms = Math.round(performance.now() - started);
  startupMs.push(ms);
  expect(ms).toBeLessThan(3000);
  return page;
}

const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

const colors = (page: Page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.body);
    return { bg: style.backgroundColor, text: style.color };
  });

const tokenColors = (name: ThemeName) => ({
  bg: rgb(themes[name].bg),
  text: rgb(themes[name].text),
});

async function openSettings(page: Page) {
  await page.getByRole('button', { name: '設定' }).click();
}

test('30 playlists scroll without moving the fixed sidebar controls', async () => {
  const page = await launch();
  const music = join(userData, 'empty-library');
  mkdirSync(music);
  await app!.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [path],
    });
  }, music);
  await importWelcomeFolder(page);
  await page.getByText('まだ曲がありません').waitFor();
  await page.evaluate(async () => {
    for (let i = 1; i <= 30; i++) {
      await window.tonic.createPlaylist(
        `プレイリスト ${String(i).padStart(2, '0')}`,
        [],
      );
    }
  });
  const nav = page.getByRole('navigation', { name: 'メイン' });
  const settings = nav.getByRole('button', { name: '設定' });
  const phone = nav.getByRole('button', { name: 'スマホ' });
  const create = nav.getByRole('button', { name: '新しいプレイリスト' });
  await expect
    .poll(() => nav.getByRole('button', { name: /^プレイリスト \d/ }).count())
    .toBe(30);
  const fixed = await Promise.all([
    phone.boundingBox(),
    settings.boundingBox(),
    create.boundingBox(),
  ]);
  await nav
    .getByRole('button', { name: 'プレイリスト 30' })
    .scrollIntoViewIfNeeded();
  expect(
    await Promise.all([
      phone.boundingBox(),
      settings.boundingBox(),
      create.boundingBox(),
    ]),
  ).toEqual(fixed);
  expect(await nav.evaluate((el) => el.scrollWidth)).toBe(
    await nav.evaluate((el) => el.clientWidth),
  );
  await phone.click();
  await settings.click();
  await create.press('Enter');
  // the new-playlist screen opens; it makes nothing by itself
  await page.getByRole('heading', { name: '新しいプレイリスト' }).waitFor();
});

const isChecked = async (page: Page, name: string) =>
  (await page.getByRole('radio', { name, checked: true }).count()) === 1;

async function screenshot(page: Page, name: string) {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({
    path: join(screenshotDir, `${name}.png`),
    scale: 'css',
  });
}

test('Windowsの設定に合わせる follows the system color scheme', async () => {
  const page = await launch();
  await page.getByText('まだ曲がありません').waitFor();
  // fonts.check() is true when no face matches at all, so count faces that actually loaded
  const loadedWeights = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter(
        (f) =>
          f.family.replaceAll('"', '') === 'IBM Plex Sans JP' &&
          f.status === 'loaded',
      )
      .map((f) => f.weight);
  });
  expect(loadedWeights).toEqual(expect.arrayContaining(['400', '600']));
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => colors(page)).toEqual(tokenColors('mono'));
  await screenshot(page, '1-system-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => colors(page)).toEqual(tokenColors('dark'));
  await screenshot(page, '2-system-dark');
});

test('ダーク and 白黒 paint the token colors', async () => {
  const page = await launch();
  await openSettings(page);
  await page.getByText('ダーク').click();
  await expect.poll(() => colors(page)).toEqual(tokenColors('dark'));
  await screenshot(page, '3-dark');
  await page.getByText('白黒').click();
  await expect.poll(() => colors(page)).toEqual(tokenColors('mono'));
  await screenshot(page, '4-light');
});

test('白黒 survives a restart, window background included', async () => {
  const page = await launch();
  await expect.poll(() => colors(page)).toEqual(tokenColors('mono'));
  const windowBg = await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.getBackgroundColor(),
  );
  expect(windowBg.toUpperCase()).toBe(themes.mono.bg.toUpperCase());
  await openSettings(page);
  expect(await isChecked(page, '白黒')).toBe(true);
  await screenshot(page, '5-light-after-restart');
});

test('a corrupt settings.json falls back to Windowsの設定に合わせる', async () => {
  writeFileSync(join(userData, 'settings.json'), '{"theme":');
  const page = await launch();
  await openSettings(page);
  expect(await isChecked(page, 'Windowsの設定に合わせる')).toBe(true);
  await screenshot(page, '6-corrupt-fallback');
});

test('a phone pairs through the QR code, and stays paired after a restart', async () => {
  let page = await launch();
  // with no phone paired, 「スマホ」 shows the code by itself
  await page
    .getByRole('navigation', { name: 'メイン' })
    .getByRole('button', { name: 'スマホ', exact: true })
    .click();
  await page.getByRole('img', { name: 'ペアリング用のQRコード' }).waitFor();
  await screenshot(page, '7-pairing-qr');
  // a second code replaces the shown one; the e2e needs its URL, which the image does not expose
  const { url } = await page.evaluate(() => window.tonic.pairingQr());
  const offer = parsePairingOffer(url)!;
  const base = `http://127.0.0.1:${offer.port}/v1`;
  const paired = await fetch(`${base}/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: offer.code, deviceName: 'e2e phone' }),
  });
  const { token } = (await paired.json()) as PairResponse;
  await expect
    .poll(() =>
      page.getByRole('img', { name: 'ペアリング用のQRコード' }).count(),
    )
    .toBe(0);
  await openSettings(page);
  await page.getByText('ペアリング済み：e2e phone').waitFor();
  await screenshot(page, '8-paired');

  await app!.close();
  page = await launch();
  await openSettings(page);
  await page.getByText('ペアリング済み：e2e phone').waitFor();
  const report = (authorization: string) =>
    fetch(`${base}/storage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({ freeBytes: 1, totalBytes: 2 }),
    }).then((r) => r.status);
  await expect.poll(() => report(`Bearer ${token}`)).toBe(204);
  expect(await report('Bearer wrong')).toBe(401);

  // looks the PC up as Android does: from a port of its own, where the answer has to come back
  const lookup = multicastDns({
    socket: createSocket('udp4'),
    port: 0,
    multicast: false,
  });
  const answers: string[] = [];
  lookup.on('response', (response) => {
    for (const a of response.answers) if (a.type === 'A') answers.push(a.data);
  });
  await expect
    .poll(() => {
      lookup.query(
        { id: 7, questions: [{ name: pcHost(offer.pcId), type: 'A' }] },
        { address: '224.0.0.251', port: 5353 },
      );
      return answers[0];
    })
    .toBeDefined();
  // a lookup from this PC itself can arrive on a virtual adapter (WSL, Hyper-V), so the answer is that adapter's
  // address; a phone on the Wi-Fi gets offer.host. Either way it must be one of this PC's own addresses.
  const own = Object.values(networkInterfaces())
    .flat()
    .map((each) => each?.address);
  expect(own).toContain(answers[0]);
  expect(own).toContain(offer.host);
  lookup.destroy();
});

test('settings keeps an unplugged output selected until the user changes it', async () => {
  const file = join(userData, 'settings.json');
  const saved = JSON.stringify({
    theme: 'dark',
    volume: 100,
    audioDevice: 'wasapi/headphones',
    audioDeviceDescription: 'ヘッドホン',
  });
  writeFileSync(file, saved);
  const page = await launch();
  await openSettings(page);

  const trigger = page.getByRole('combobox', { name: '出力先' });
  await expect
    .poll(() => trigger.textContent())
    .toContain('ヘッドホン（未接続）');
  expect(readFileSync(file, 'utf8')).toBe(saved);

  for (const [width, height] of [
    [1440, 900],
    [800, 640],
  ] as const) {
    await app!.evaluate(
      ({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0]!.setContentSize(...size);
      },
      [width, height] as const,
    );
    await expect
      .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
      .toEqual([width, height]);
    await trigger.scrollIntoViewIfNeeded();
    await screenshot(page, `d-07d-disconnected-${width}x${height}`);
  }

  await trigger.click();
  await page.getByRole('option', { name: 'Windowsの既定のデバイス' }).click();
  await expect
    .poll(() => trigger.textContent())
    .toContain('Windowsの既定のデバイス');
  expect(JSON.parse(readFileSync(file, 'utf8')).audioDevice).toBe('auto');
});
