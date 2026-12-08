import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const zipUrl =
  'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip';
const zipSha256 =
  'c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd';
const exeSha256 =
  'dd3e3adb8987bf88fc26d5f7d9cf9b5b096980f86b63698c3b1e2f34c654fe3b';

const mpvDir = join(import.meta.dirname, '..', 'resources', 'mpv');
const exe = join(mpvDir, 'mpv.exe');

const sha256 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex');

if (existsSync(exe) && sha256(readFileSync(exe)) === exeSha256) {
  console.log(`mpv.exe is up to date in ${mpvDir}`);
} else {
  const response = await fetch(zipUrl);
  if (!response.ok) throw new Error(`${zipUrl}: HTTP ${response.status}`);
  const zip = new Uint8Array(await response.arrayBuffer());
  const got = sha256(zip);
  if (got !== zipSha256)
    throw new Error(`zip SHA-256 is ${got}, expected ${zipSha256}`);

  const work = mkdtempSync(join(tmpdir(), 'tonic-mpv-'));
  try {
    writeFileSync(join(work, 'mpv.zip'), zip);
    // Windows' own tar (bsdtar) reads zip; the one Git Bash puts first on PATH does not
    const tar = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'tar.exe',
    );
    await promisify(execFile)(tar, ['-xf', 'mpv.zip', 'mpv.exe'], {
      cwd: work,
    });
    const exeGot = sha256(readFileSync(join(work, 'mpv.exe')));
    if (exeGot !== exeSha256)
      throw new Error(`mpv.exe SHA-256 is ${exeGot}, expected ${exeSha256}`);
    mkdirSync(mpvDir, { recursive: true });
    renameSync(join(work, 'mpv.exe'), exe);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`mpv.exe written to ${mpvDir}`);
}
