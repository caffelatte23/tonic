// Writes a fake music library of tagged, playable files for tests and perf runs.
//   node apps/desktop/scripts/make-fixture-library.ts <dir> [count=1000] [seconds=30]
// About 85% FLAC, the rest MP3 / M4A / Opus, ten songs per album, every 50th file untagged.
// Safe to rerun: existing files are kept, and each file appears in one rename.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

import ffmpeg from 'ffmpeg-static';

const run = promisify(execFile);
const ffmpegPath = ffmpeg as unknown as string;

const encoders = {
  flac: ['-c:a', 'flac', '-sample_fmt', 's16'],
  mp3: ['-c:a', 'libmp3lame', '-b:a', '256k'],
  m4a: ['-c:a', 'aac', '-b:a', '256k'],
  opus: ['-c:a', 'libopus', '-b:a', '160k'],
} as const;
type Ext = keyof typeof encoders;

const artists = [
  'Aoi Hoshino',
  'ハナレグミ楽団',
  'The Paper Lanterns',
  '坂本 みどり',
  'Northbound Trio',
  'Kaito & the Tides',
];
const genres = ['Jazz', 'Pop', 'ロック', 'Ambient', 'Classical'];

/** Two independent pink noise channels: FLAC cannot shrink it much, so sizes look like real music. */
async function baseClip(ext: Ext, seconds: number) {
  const dir = join(tmpdir(), 'tonic-fixture-base');
  const file = join(dir, `base-${seconds}s.${ext}`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const noise = (seed: number) =>
    `anoisesrc=d=${seconds}:c=pink:a=0.3:r=44100:seed=${seed}`;
  await run(ffmpegPath, [
    ...['-y', '-v', 'error', '-filter_complex'],
    `${noise(1)}[l];${noise(2)}[r];[l][r]amerge=inputs=2`,
    ...encoders[ext],
    `${file}.tmp.${ext}`,
  ]);
  renameSync(`${file}.tmp.${ext}`, file);
  return file;
}

export type FixtureTrack = {
  relPath: string;
  ext: Ext;
  tags: Record<string, string> | null;
};

/** The deterministic plan for track `i`: where it goes and which tags it carries. */
export function fixtureTrack(i: number): FixtureTrack {
  const ext: Ext = (['mp3', 'm4a', 'opus'] as const)[i % 20] ?? 'flac';
  if (i % 50 === 49) {
    return { relPath: `Unsorted/track-${i}.${ext}`, ext, tags: null };
  }
  const albumNo = Math.floor(i / 10);
  const trackNo = (i % 10) + 1;
  const compilation = albumNo % 7 === 6;
  const artist = artists[(compilation ? i : Math.floor(albumNo / 3)) % 6]!;
  const albumArtist = compilation ? 'Various Artists' : artist;
  const album = `Album ${albumNo + 1}`;
  const title = `Song ${i + 1}`;
  return {
    relPath: `${albumArtist}/${album}/${String(trackNo).padStart(2, '0')} ${title}.${ext}`,
    ext,
    tags: {
      title,
      artist,
      album_artist: albumArtist,
      album,
      track: String(trackNo),
      disc: '1',
      date: String(1990 + (albumNo % 30)),
      genre: genres[albumNo % genres.length]!,
    },
  };
}

async function writeTrack(
  dir: string,
  i: number,
  seconds: number,
  plan: typeof fixtureTrack,
) {
  const { relPath, ext, tags } = plan(i);
  const out = join(dir, relPath);
  if (existsSync(out)) return out;
  mkdirSync(dirname(out), { recursive: true });
  // the comment keeps every file's bytes unique, untagged ones included
  const metadata = Object.entries({ ...tags, comment: `fixture ${i}` }).flatMap(
    ([key, value]) => ['-metadata', `${key}=${value}`],
  );
  const tmp = join(dirname(out), `.tmp-${i}.${ext}`);
  await run(ffmpegPath, [
    ...['-y', '-v', 'error', '-i', await baseClip(ext, seconds)],
    ...['-map', '0:a', '-c', 'copy', '-map_metadata', '-1'],
    ...(ext === 'mp3' ? ['-id3v2_version', '3'] : []),
    ...metadata,
    tmp,
  ]);
  renameSync(tmp, out);
  return out;
}

/** Writes tracks `from` .. `from + count - 1` into `dir`; returns their paths. */
export async function makeFixtureLibrary(
  dir: string,
  { count = 1000, seconds = 30, from = 0, plan = fixtureTrack } = {},
) {
  const indexes = Array.from({ length: count }, (_, k) => from + k);
  // base clips first, so parallel writers never race to create them
  await Promise.all(
    (Object.keys(encoders) as Ext[]).map((ext) => baseClip(ext, seconds)),
  );
  const paths: string[] = [];
  const worker = async () => {
    for (let i = indexes.shift(); i !== undefined; i = indexes.shift())
      paths.push(await writeTrack(dir, i, seconds, plan));
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return paths;
}

if (import.meta.main) {
  const [dir, count = '1000', seconds = '30'] = process.argv.slice(2);
  if (!dir) {
    console.error('usage: make-fixture-library.ts <dir> [count] [seconds]');
    process.exit(1);
  }
  const started = performance.now();
  const paths = await makeFixtureLibrary(dir, {
    count: Number(count),
    seconds: Number(seconds),
  });
  const bytes = paths.reduce((sum, path) => sum + statSync(path).size, 0);
  console.log(
    `${paths.length} files, ${(bytes / 1e9).toFixed(2)} GB in ${dir} (${Math.round(performance.now() - started)} ms)`,
  );
}
