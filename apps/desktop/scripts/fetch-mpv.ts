// Puts the official mpv build at resources/mpv/mpv.exe:  pnpm --filter @tonic/desktop fetch-mpv
// The mpv-player/mpv GitHub CI build (the `git-release` tag): mpv.io names it as the only build not made by
// a third party. Safe to rerun: an mpv.exe with the pinned hash is kept as is.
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

// shortcut: `git-release` is a rolling tag and GitHub replaces its assets on each CI run, so this URL
// stops resolving once mpv publishes a newer build; then pick the current asset, check its digest with
// `gh api repos/mpv-player/mpv/releases/tags/git-release`, and update the three pins below.
const zipUrl =
  'https://github.com/mpv-player/mpv/releases/download/git-release/mpv-v0.42.0-dev-g6a9819831-46259886005-x86_64-w64-mingw32-full.zip';
/** The digest GitHub lists for the asset. */
const zipSha256 =
  'e17af9f04da1841d6c858b4d9fde548a703aec6bc82758d23c09ca292dd11de7';
/** mpv.exe inside that zip. */
const exeSha256 =
  'b4af50e75ab8a6b4068b301170ec1f62d4a5df32a3236a816a1fb36076fde756';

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
