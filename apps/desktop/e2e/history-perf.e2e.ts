// Does the play history slow the song list down? The library view of 10,000 synthetic songs with 10,000
// play events against the same songs with none: in-process (view()) and in the app (the IPC the song list
// loads through). Each pair is timed alternately, so drift and garbage collection hit both sides alike.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Database from 'better-sqlite3';
import { _electron, type ElectronApplication } from 'playwright-core';
import { afterAll, expect, test } from 'vitest';

import { openLibrary } from '../src/main/library/library.ts';

const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-history-perf-'));
const songs = 10_000;
const events = 10_000;
const apps: ElectronApplication[] = [];

afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  rmSync(work, { recursive: true, force: true });
});

type Stats = { median: number; min: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return {
    median: sorted[sorted.length >> 1]!,
    min: sorted[0]!,
    max: sorted.at(-1)!,
  };
};
const show = ({ median, min, max }: Stats) =>
  `median ${median.toFixed(1)} ms (min ${min.toFixed(1)}, max ${max.toFixed(1)})`;

/** Times `a` and `b` turn about, `runs` times each after two warm-up rounds. */
async function alternate(
  a: () => unknown,
  b: () => unknown,
  runs = 41,
): Promise<[Stats, Stats]> {
  const ms: [number[], number[]] = [[], []];
  for (let i = 0; i < runs + 2; i++) {
    for (const [side, work] of [a, b].entries()) {
      const started = performance.now();
      await work();
      if (i >= 2) ms[side]!.push(performance.now() - started);
    }
  }
  return [stats(ms[0]), stats(ms[1])];
}

/** A profile whose library holds the songs, under a folder that does not exist so no scan touches them. */
async function profile(name: string, withEvents: boolean) {
  const dir = join(work, name);
  const file = join(dir, 'library.db');
  mkdirSync(dir);
  await openLibrary(file, () => {}).close();
  const db = new Database(file);
  db.prepare('insert into roots (id, path) values (1, ?)').run(
    join(dir, 'gone'),
  );
  const track = db.prepare(
    `insert into tracks (rootId, relPath, size, mtimeMs, format, title, artist, album, durationMs)
     values (1, ?, 1, 1, 'flac', ?, 'Artist', ?, 180000)`,
  );
  // 2,000 songs with five events each, one event in five a skip
  const event = db.prepare(
    "insert into play_events (id, trackId, kind, at, source) values (?, ?, ?, ?, 'pc')",
  );
  db.transaction(() => {
    for (let i = 0; i < songs; i++)
      track.run(`a/${i}.flac`, `Song ${i}`, `Album ${i % 1000}`);
    for (let i = 0; withEvents && i < events; i++)
      event.run(
        `e${i}`,
        1 + ((i * 7919) % 2000),
        i % 5 === 0 ? 'skip' : 'play',
        1_700_000_000_000 + i * 60_000,
      );
  })();
  db.close();
  return { dir, file };
}

async function launch(dir: string) {
  const app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: { ...process.env, TONIC_USER_DATA: dir, TONIC_MPV_AO: 'null' },
  });
  apps.push(app);
  const page = await app.firstWindow();
  await page.getByText(`${songs} 曲`, { exact: true }).waitFor();
  // the rows stay in the page: handing 10,000 of them back to Playwright would be most of the time
  return () => page.evaluate(async () => void (await window.tonic.library()));
}

test('10,000 play events slow the song list by less than 50 ms', async () => {
  const none = await profile('none', false);
  const played = await profile('played', true);

  const libraries = [none, played].map(({ file }) =>
    openLibrary(file, () => {}),
  );
  const [withNone, withPlayed] = libraries;
  const counted = withPlayed!
    .view()
    .tracks.reduce((sum, track) => sum + track.playCount, 0);
  const [viewNone, viewPlayed] = await alternate(
    () => withNone!.view(),
    () => withPlayed!.view(),
  );
  await Promise.all(libraries.map((library) => library.close()));

  // the work the history adds, alone: the aggregate the view joins in
  const db = new Database(played.file, { readonly: true });
  const aggregate = db.prepare(
    "select trackId, count(*), max(at) from play_events where kind = 'play' group by trackId",
  );
  const rows = db.prepare(
    'select t.id, t.title, t.relPath, r.path from tracks t join roots r on r.id = t.rootId where t.removedAt is null',
  );
  const [sqlRows, sqlAggregate] = await alternate(
    () => rows.all(),
    () => aggregate.all(),
  );
  const plan = (
    db
      .prepare(
        `explain query plan select t.id, p.count from tracks t left join
         (select trackId, count(*) as count from play_events where kind = 'play' group by trackId) p
         on p.trackId = t.id where t.removedAt is null`,
      )
      .all() as { detail: string }[]
  ).map((step) => step.detail);
  db.close();

  const [ipcNone, ipcPlayed] = await alternate(
    await launch(none.dir),
    await launch(played.dir),
  );

  console.log(
    `[perf] view() of ${songs} songs: ${show(viewNone)} with no events; ${show(viewPlayed)} with ${events}`,
  );
  console.log(
    `[perf] library IPC in the app: ${show(ipcNone)} with no events; ${show(ipcPlayed)} with ${events}`,
  );
  console.log(
    `[perf] SQL alone: the song rows ${show(sqlRows)}; the play aggregate ${show(sqlAggregate)}`,
  );
  console.log(`[perf] plan: ${plan.join(' | ')}`);
  // the events really reach the view: 8,000 plays counted
  expect(counted).toBe(8000);
  expect(viewPlayed.median - viewNone.median).toBeLessThan(50);
  expect(ipcPlayed.median - ipcNone.median).toBeLessThan(50);
}, 300_000);
