// Drives the installed app on one Android device over adb and checks the theme setting end to end.
//
//   pnpm --filter @tonic/mobile verify:theme
//
// Run it against a release build (cd android && gradlew assembleRelease, then adb install).
// A debug build loads JS from Metro, so its start time is reported but not judged, and after
// am force-stop it reopens into the dev launcher, so the restart check fails there.
// TotalTime ends at the app's first frame, which expo-splash-screen holds until React content appears.
//
// Env:
//   ANDROID_SERIAL   which device to drive. Required when more than one device is connected.
//   ANDROID_HOME     used to find adb when it is not on PATH.
//   SCREENSHOT_DIR   where the screenshots go (default: <os tmp>/tonic-verify-theme).
//
// It never clears app data. It changes the theme through the settings screen, puts back the
// option that was selected before, and restores `cmd uimode night` even when a check fails.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { inflateSync } from 'node:zlib';

import { themes } from '../../../packages/tokens/src/tokens.ts';

const pkg = 'com.caffelatte23.tonic';
const activity = `${pkg}/.MainActivity`;
const startBudgetMs = 2000;
// screencap is a lossless 8-bit copy of the framebuffer, so a match is normally exact;
// ±2 absorbs rounding if the device applies a color mode before composing
const tolerance = 2;
const screenshotDir =
  process.env.SCREENSHOT_DIR ?? join(tmpdir(), 'tonic-verify-theme');

const adbPath = (() => {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const fromSdk = sdk && join(sdk, 'platform-tools', exe);
  return fromSdk && existsSync(fromSdk) ? fromSdk : 'adb';
})();

function devices() {
  return execFileSync(adbPath, ['devices'], { encoding: 'utf8' })
    .split('\n')
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([, state]) => state === 'device')
    .map(([serial]) => serial);
}

const connected = devices();
const serial = process.env.ANDROID_SERIAL;
if (!serial && connected.length !== 1) {
  console.error(
    `${connected.length} devices connected (${connected.join(', ') || 'none'}); set ANDROID_SERIAL to pick one.`,
  );
  process.exit(2);
}
if (serial && !connected.includes(serial)) {
  console.error(`ANDROID_SERIAL=${serial} is not connected.`);
  process.exit(2);
}
const target = serial ?? connected[0];

const adb = (...args) =>
  execFileSync(adbPath, ['-s', target, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
const adbBinary = (...args) =>
  execFileSync(adbPath, ['-s', target, ...args], { maxBuffer: 64 << 20 });
const shell = (...args) => adb('shell', ...args).trim();

// --- PNG: just enough to read one pixel of `screencap -p` (8-bit RGB or RGBA, not interlaced)

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const [bitDepth, colorType, , , interlace] = data.subarray(8);
      channels = { 2: 3, 6: 4 }[colorType];
      if (bitDepth !== 8 || !channels || interlace !== 0) {
        throw new Error(
          `unsupported PNG: depth ${bitDepth}, type ${colorType}`,
        );
      }
    } else if (type === 'IDAT') {
      idat.push(data);
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c =
        x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const predictor = [
        0,
        a,
        b,
        (a + b) >> 1,
        pa <= pb && pa <= pc ? a : pb <= pc ? b : c,
      ][filter];
      pixels[y * stride + x] = (line[x] + predictor) & 0xff;
    }
  }
  return {
    width,
    height,
    hexAt(x, y) {
      const i = y * stride + x * channels;
      return `#${[...pixels.subarray(i, i + 3)]
        .map((v) => v.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()}`;
    },
  };
}

function close(actual, expected) {
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return [0, 1, 2].every(
    (i) => Math.abs(channel(actual, i) - channel(expected, i)) <= tolerance,
  );
}

// --- UI

function uiNodes() {
  shell('uiautomator', 'dump', '/sdcard/tonic-ui.xml');
  const xml = shell('cat', '/sdcard/tonic-ui.xml');
  shell('rm', '-f', '/sdcard/tonic-ui.xml');
  return [...xml.matchAll(/<node [^>]*>/g)].map(([tag]) => {
    const attr = Object.fromEntries(
      [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]),
    );
    const [x1, y1, x2, y2] = attr.bounds.match(/\d+/g).map(Number);
    return { ...attr, x1, y1, x2, y2, cx: (x1 + x2) >> 1, cy: (y1 + y2) >> 1 };
  });
}

const labelOf = (node) => node.text || node['content-desc'];

async function tap(label) {
  for (let attempt = 0; attempt < 10; attempt++) {
    const node = uiNodes().find(
      (n) => n.package === pkg && labelOf(n) === label,
    );
    if (node) {
      shell('input', 'tap', String(node.cx), String(node.cy));
      return node;
    }
    await sleep(500);
  }
  throw new Error(`"${label}" is not on screen`);
}

function checkedThemeLabel() {
  const nodes = uiNodes();
  const checked = nodes.find(
    (n) => n.checkable === 'true' && n.checked === 'true',
  );
  if (!checked) return undefined;
  return nodes.find(
    (n) =>
      n.text &&
      n.cx >= checked.x1 &&
      n.cx <= checked.x2 &&
      n.cy >= checked.y1 &&
      n.cy <= checked.y2,
  )?.text;
}

async function launch() {
  shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  const out = shell('am', 'start', '-W', '-n', activity);
  const total = Number(out.match(/TotalTime: (\d+)/)?.[1]);
  const state = out.match(/LaunchState: (\w+)/)?.[1] ?? '?';
  return { total, state };
}

// --- checks

const failures = [];
let shot = 0;

/** Polls the screen until the background matches, so slow recompositions don't flake. */
async function expectTheme(name, expected) {
  let png;
  let bg;
  for (let attempt = 0; attempt < 10; attempt++) {
    png = adbBinary('exec-out', 'screencap', '-p');
    const image = decodePng(png);
    // an empty area: below the settings rows, above the tab bar; empty on the library screen too
    bg = image.hexAt(image.width >> 1, Math.round(image.height * 0.6));
    if (close(bg, expected.bg)) break;
    await sleep(500);
  }
  const ok = close(bg, expected.bg);
  writeFileSync(
    join(screenshotDir, `${++shot}-${name}${ok ? '' : '-FAILED'}.png`),
    png,
  );
  const line = `${ok ? 'PASS' : 'FAIL'} ${name}: bg ${bg} (want ${expected.bg})`;
  console.log(line);
  if (!ok) failures.push(line);
}

function setNight(mode) {
  shell('cmd', 'uimode', 'night', mode);
}

mkdirSync(screenshotDir, { recursive: true });
if (!shell('pm', 'path', pkg)) {
  console.error(`${pkg} is not installed on ${target}.`);
  process.exit(2);
}
shell('input', 'keyevent', 'KEYCODE_WAKEUP');
if (/isKeyguardShowing=true/.test(shell('dumpsys', 'window'))) {
  console.error(`${target} is locked; unlock it and run again.`);
  process.exit(2);
}
const debuggable = /DEBUGGABLE/.test(shell('dumpsys', 'package', pkg));
const originalNight = shell('cmd', 'uimode', 'night').match(
  /Night mode: (\w+)/,
)?.[1];
console.log(
  `device ${target}, ${debuggable ? 'debug' : 'release'} build, night mode was ${originalNight}`,
);

let originalChoice;
try {
  await launch();
  await tap('設定');
  originalChoice = checkedThemeLabel();

  await tap('端末に合わせる');
  setNight('no');
  await expectTheme('system-light', themes.mono);
  setNight('yes');
  await expectTheme('system-dark', themes.dark);

  setNight('no');
  await tap('ダーク');
  await expectTheme('dark-on-light-system', themes.dark);
  setNight('yes');
  await tap('ライト');
  await expectTheme('light-on-dark-system', themes.mono);

  setNight('no');
  await tap('ダーク');
  await expectTheme('dark-before-restart', themes.dark);
  shell('am', 'force-stop', pkg);
  await launch();
  await expectTheme('dark-after-restart', themes.dark);

  const runs = [];
  for (let i = 0; i < 3; i++) {
    shell('am', 'force-stop', pkg);
    await sleep(1000);
    runs.push(await launch());
  }
  const worst = Math.max(...runs.map((r) => r.total));
  const summary = runs.map((r) => `${r.total}ms ${r.state}`).join(', ');
  if (debuggable) {
    console.log(
      `INFO cold start (debug build, loads JS from Metro; budget not applied): ${summary}`,
    );
  } else {
    const ok = runs.every((r) => r.state === 'COLD') && worst <= startBudgetMs;
    const line = `${ok ? 'PASS' : 'FAIL'} cold start TotalTime: ${summary} (budget ${startBudgetMs}ms)`;
    console.log(line);
    if (!ok) failures.push(line);
  }
} catch (error) {
  failures.push(String(error));
  console.error(error);
} finally {
  try {
    if (originalChoice) {
      await tap('設定');
      await tap(originalChoice);
      console.log(`restored theme choice: ${originalChoice}`);
    }
  } catch (error) {
    console.error(`could not restore theme choice ${originalChoice}: ${error}`);
  }
  try {
    if (originalNight) setNight(originalNight);
    console.log(`night mode restored to ${originalNight}`);
  } catch (error) {
    failures.push(`could not restore night mode ${originalNight}: ${error}`);
  }
  console.log(`screenshots in ${screenshotDir}`);
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`);
  process.exit(1);
}
