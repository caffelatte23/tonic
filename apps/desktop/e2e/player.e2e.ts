import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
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
// TONIC_PACKAGED_EXE runs these tests against a packaged app (pnpm package) instead of the dev build
const packagedExe = process.env.TONIC_PACKAGED_EXE;
const executablePath =
  packagedExe ?? (createRequire(import.meta.url)('electron') as string);
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-player-'));
const userData = join(work, 'profile');
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;
let started: number[] = [];

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 3, seconds: 3 });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
});

afterAll(() => rmSync(work, { recursive: true, force: true }));

const mpvPids = () =>
  execFileSync(
    'tasklist',
    ['/FI', 'IMAGENAME eq mpv.exe', '/FO', 'CSV', '/NH'],
    { encoding: 'utf8' },
  )
    .split('\n')
    .filter((line) => line.startsWith('"mpv.exe"'))
    .map((line) => Number(line.split('","')[1]));

async function launch(): Promise<Page> {
  started = [];
  app = await _electron.launch({
    executablePath,
    args: packagedExe ? [] : [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: userData,
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  app.process().stdout?.on('data', (chunk: Buffer) => {
    for (const match of String(chunk).matchAll(
      /\[player\] playback started .* at ([\d.]+)/g,
    ))
      started.push(Number(match[1]));
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, music);
  const page = await app.firstWindow();
  const add = page.getByRole('button', { name: 'フォルダを追加' });
  await add.or(page.locator('tbody tr').first()).waitFor();
  if (await add.isVisible()) await importWelcomeFolder(page);
  await expect.poll(() => page.locator('tbody tr').count()).toBe(3);
  return page;
}

const bar = (page: Page) => page.getByRole('contentinfo', { name: '再生' });
const mpvProperty = (pid: number, name: string) =>
  new Promise<unknown>((resolve, reject) => {
    const socket = connect(`\\\\.\\pipe\\tonic-mpv-${pid}-1`, () => {
      socket.write(
        JSON.stringify({ command: ['get_property', name], request_id: 1 }) +
          '\n',
      );
    });
    let pending = '';
    socket.on('data', (chunk: Buffer) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const reply = JSON.parse(line);
        if (reply.request_id === 1) {
          socket.destroy();
          resolve(reply.data);
          break;
        }
      }
    });
    socket.once('error', reject);
    socket.setTimeout(1000, () =>
      socket.destroy(new Error('mpv property query timed out')),
    );
  });

test('the volume slider updates mpv and survives a restart', async () => {
  let page = await launch();
  let volume = bar(page).getByRole('slider', { name: '音量' });
  await page.getByRole('cell', { name: 'Song 1', exact: true }).dblclick();
  await volume.press('PageDown');
  await expect.poll(() => volume.inputValue()).toBe('90');
  const pid = await app!.evaluate(() => process.pid);
  await expect.poll(() => mpvProperty(pid, 'volume')).toBe(90);
  const control = bar(page).locator('[data-slot=slider-control]').last();
  await control.click();
  await expect.poll(() => volume.inputValue()).toBe('50');
  await expect.poll(() => mpvProperty(pid, 'volume')).toBe(50);

  await app!.close();
  page = await launch();
  volume = bar(page).getByRole('slider', { name: '音量' });
  await expect.poll(() => volume.inputValue()).toBe('50');
  const restartedPid = await app!.evaluate(() => process.pid);
  await expect.poll(() => mpvProperty(restartedPid, 'volume')).toBe(50);
});

const elapsedMs = async (page: Page) => {
  const [m = 0, s = 0] = (await page.getByTestId('elapsed').textContent())!
    .split(':')
    .map(Number);
  return (m * 60 + s) * 1000;
};
/** Whether the app keeps Windows from suspending it (Electron numbers its blockers from 0). */
const keepsAwake = () =>
  app!.evaluate(({ powerSaveBlocker }) =>
    Array.from({ length: 50 }, (_, id) => powerSaveBlocker.isStarted(id)).some(
      Boolean,
    ),
  );

test('double-clicking a song plays it, the album rolls on, and quitting leaves no mpv', async () => {
  const before = mpvPids();
  const page = await launch();
  await page.getByRole('cell', { name: 'Song 1', exact: true }).dblclick();
  await expect.poll(() => bar(page).getByText('Song 1').count()).toBe(1);
  await expect
    .poll(() => elapsedMs(page), { timeout: 5000 })
    .toBeGreaterThan(0);
  expect(await page.locator('tr[aria-current=true]').textContent()).toContain(
    'Song 1',
  );
  if (screenshotDir) {
    mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: join(screenshotDir, 'pr05-bar.png') });
  }

  await expect
    .poll(() => bar(page).getByText('Song 2').count(), { timeout: 6000 })
    .toBe(1);
  expect(await page.locator('tr[aria-current=true]').textContent()).toContain(
    'Song 2',
  );

  const ours = mpvPids().filter((pid) => !before.includes(pid));
  expect(ours).toHaveLength(1);
  await app!.close();
  app = undefined;
  expect(mpvPids().filter((pid) => ours.includes(pid))).toEqual([]);
});

test('force-quitting Electron leaves no mpv', async () => {
  const before = mpvPids();
  const main = spawn(executablePath, packagedExe ? [] : [appDir], {
    env: { ...process.env, TONIC_USER_DATA: userData, TONIC_MPV_AO: 'null' },
    stdio: 'ignore',
  });
  let mpvPid: number | undefined;
  try {
    const pipe = `\\\\.\\pipe\\tonic-mpv-${main.pid}-1`;
    await expect
      .poll(
        () =>
          new Promise<boolean>((resolve) => {
            const socket = connect(pipe, () => {
              socket.destroy();
              resolve(true);
            }).once('error', () => resolve(false));
          }),
        { timeout: 15_000 },
      )
      .toBe(true);
    const ours = mpvPids().filter((pid) => !before.includes(pid));
    expect(ours).toHaveLength(1);
    [mpvPid] = ours;
    execFileSync('taskkill', ['/F', '/PID', String(main.pid)]);
    await expect.poll(() => mpvPids().includes(mpvPid!)).toBe(false);
  } finally {
    main.kill();
    if (mpvPid !== undefined && mpvPids().includes(mpvPid))
      execFileSync('taskkill', ['/F', '/PID', String(mpvPid)]);
  }
});

test('after mpv dies, a resume from sleep starts it again and the song plays on from where it was', async () => {
  const before = mpvPids();
  const page = await launch();
  await page.getByRole('cell', { name: 'Song 3', exact: true }).dblclick();
  await expect
    .poll(() => elapsedMs(page), { timeout: 5000 })
    .toBeGreaterThan(0);
  expect(await keepsAwake()).toBe(true);
  await page.getByRole('button', { name: '一時停止' }).click();
  await expect
    .poll(() => page.getByRole('button', { name: '再生' }).count())
    .toBe(1);
  await expect.poll(keepsAwake).toBe(false);

  for (const pid of mpvPids().filter((id) => !before.includes(id)))
    execFileSync('taskkill', ['/F', '/PID', String(pid)]);
  await expect
    .poll(() => bar(page).getByRole('alert').textContent())
    .toContain('mpv が止まりました');

  await app!.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'));
  await expect.poll(() => bar(page).getByText('Song 3').count()).toBe(1);
  await expect
    .poll(() => page.getByRole('button', { name: '再生' }).count())
    .toBe(1);
  const at = await elapsedMs(page);
  await page.getByRole('button', { name: '再生' }).click();
  await expect
    .poll(() => elapsedMs(page), { timeout: 5000 })
    .toBeGreaterThan(at);
});

test('double-click to playback start (perf)', async () => {
  const page = await launch();
  await page.evaluate(() => {
    document.addEventListener(
      'dblclick',
      () => {
        (window as unknown as { dblclickAt: number }).dblclickAt =
          performance.timeOrigin + performance.now();
      },
      true,
    );
  });
  const runs: number[] = [];
  for (let i = 0; i < 9; i++) {
    const seen = started.length;
    await page
      .getByRole('cell', { name: `Song ${(i % 3) + 1}`, exact: true })
      .dblclick();
    await expect.poll(() => started.length, { timeout: 5000 }).toBe(seen + 1);
    const clicked = await page.evaluate(
      () => (window as unknown as { dblclickAt: number }).dblclickAt,
    );
    runs.push(started[seen]! - clicked);
    await page.waitForTimeout(300);
  }
  const sorted = runs.toSorted((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  console.log(
    `[perf] dblclick to playback-restart (ao=${process.env.TONIC_MPV_AO ?? 'null'}): ${runs.map((ms) => ms.toFixed(1)).join(', ')} ms; median ${median.toFixed(1)} ms`,
  );
  expect(median).toBeLessThan(300);
});

test('startup opens audio without playing a song and releases it after the delay', async () => {
  process.env.TONIC_CLOSE_DELAY_MS = '5000';
  await launch().finally(() => delete process.env.TONIC_CLOSE_DELAY_MS);
  const pid = await app!.evaluate(() => process.pid);
  await expect.poll(() => mpvProperty(pid, 'eof-reached')).toBe(true);
  expect(started).toEqual([]);
  await expect
    .poll(() => mpvProperty(pid, 'idle-active'), { timeout: 7000 })
    .toBe(true);
});

test('the last song stops at its end, and plays again after the close delay let mpv go of it', async () => {
  process.env.TONIC_CLOSE_DELAY_MS = '2000';
  const page = await launch().finally(
    () => delete process.env.TONIC_CLOSE_DELAY_MS,
  );
  await page.getByRole('cell', { name: 'Song 3', exact: true }).dblclick();
  await expect
    .poll(() => page.getByRole('button', { name: '一時停止' }).count())
    .toBe(1);

  await expect
    .poll(() => page.getByRole('button', { name: '再生' }).count(), {
      timeout: 6000,
    })
    .toBe(1);
  expect(await bar(page).getByText('Song 3').count()).toBe(1);
  expect(await elapsedMs(page)).toBeGreaterThanOrEqual(2000);

  await expect.poll(() => elapsedMs(page), { timeout: 5000 }).toBe(0);
  expect(await bar(page).getByText('Song 3').count()).toBe(1);
  await page.getByRole('button', { name: '再生' }).click();
  await expect
    .poll(() => elapsedMs(page), { timeout: 5000 })
    .toBeGreaterThan(0);
  expect(await bar(page).getByText('Song 3').count()).toBe(1);
});
