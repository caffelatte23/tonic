import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  albumKey,
  dayMs,
  type PlaylistId,
  type SmartQuery,
  type TrackId,
} from '@tonic/core';
import {
  parsePairingOffer,
  parseTrackList,
  toDownload,
  type PairResponse,
  type PhoneStorage,
  type SyncProgress,
} from '@tonic/core/sync';
import Database from 'better-sqlite3';
import {
  _electron,
  type ElectronApplication,
  type Page,
} from 'playwright-core';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import {
  fixtureTrack,
  makeFixtureLibrary,
} from '../scripts/make-fixture-library.ts';
import { openLibrary } from '../src/main/library/library.ts';

// Thirty 2 s songs: Song 1-10 are Album 1, Song 11-20 Album 2, Song 21-30 Album 3.
const appDir = join(import.meta.dirname, '..');
const executablePath = createRequire(import.meta.url)('electron') as string;
const work = mkdtempSync(join(tmpdir(), 'tonic-e2e-sync-'));
const music = join(work, 'music');
const screenshotDir = process.env.SCREENSHOT_DIR;

let app: ElectronApplication | undefined;

beforeAll(async () => {
  await makeFixtureLibrary(music, { count: 30, seconds: 2 });
}, 120_000);

afterEach(async () => {
  await app?.close();
  app = undefined;
}, 30_000);

afterAll(() => rmSync(work, { recursive: true, force: true }));

async function launch(userData: string): Promise<Page> {
  app = await _electron.launch({
    executablePath,
    args: [appDir],
    env: {
      ...process.env,
      TONIC_USER_DATA: userData,
      TONIC_MPV_AO: process.env.TONIC_MPV_AO ?? 'null',
    },
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, music);
  return app.firstWindow();
}

const shoot = async (page: Page, name: string) => {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, name) });
};

const nav = (page: Page) => page.getByRole('navigation', { name: 'メイン' });
const openSync = (page: Page) =>
  nav(page).getByRole('button', { name: 'スマホ', exact: true }).click();
const album = (page: Page, name: string) =>
  page
    .getByRole('list', { name: 'アルバム' })
    .getByRole('checkbox', { name: new RegExp(`^${name}(?![0-9])`) });
const status = (page: Page) => page.getByRole('main').locator('output');

/** The folder button picks `music`; resolves once its 30 songs are in. */
async function addMusic(page: Page) {
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  // the song table draws only the rows in view, so count what main has
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.tonic.library()).tracks.length),
    )
    .toBe(30);
}

/** A stand-in phone that pairs, and then talks to the PC as the real one does. */
async function pairPhone(page: Page) {
  const { url } = await page.evaluate(() => window.tonic.pairingQr());
  const offer = parsePairingOffer(url)!;
  const base = `http://127.0.0.1:${offer.port}/v1`;
  const json = { 'content-type': 'application/json' };
  const { token } = (await (
    await fetch(`${base}/pair`, {
      method: 'POST',
      headers: json,
      body: JSON.stringify({ code: offer.code, deviceName: 'e2e phone' }),
    })
  ).json()) as PairResponse;
  const headers = { authorization: `Bearer ${token}` };
  const get = (path: string) => fetch(`${base}/${path}`, { headers });
  const post = (path: string, body: unknown) =>
    fetch(`${base}/${path}`, {
      method: 'POST',
      headers: { ...headers, ...json },
      body: JSON.stringify(body),
    }).then((r) => r.status);
  const snapshot = async () =>
    parseTrackList(await (await get('tracks')).json())!;
  return {
    snapshot,
    tracks: async () => (await snapshot()).tracks,
    file: async (id: TrackId) => (await get(`files/${id}`)).bytes(),
    report: (freeBytes: number, songBytes?: number) =>
      post('storage', {
        freeBytes,
        totalBytes: 128e9,
        songBytes,
      } satisfies Partial<PhoneStorage>),
    progress: (progress: SyncProgress) => post('progress', progress),
  };
}

type Stats = { median: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, max: sorted.at(-1)! };
};
const show = ({ median, max }: Stats) =>
  `p50 ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`;

test('in a 10,000-song library with 500 albums and three smart playlists chosen, a check is painted in under 200 ms', async () => {
  const dir = join(work, 'perf');
  const file = join(dir, 'library.db');
  mkdirSync(dir);
  await openLibrary(file, () => {}).close();
  const db = new Database(file);
  db.prepare('insert into roots (id, path) values (1, ?)').run(
    join(dir, 'gone'),
  );
  const track = db.prepare(
    `insert into tracks (rootId, relPath, size, mtimeMs, format, title, artist, album, genre, durationMs, addedAt)
     values (1, ?, ?, 1, 'flac', ?, ?, ?, ?, 180000, ?)`,
  );
  const play = db.prepare(
    `insert into play_events (id, trackId, kind, at, source) values (?, ?, 'play', ?, 'pc')`,
  );
  const genres = ['Jazz', 'Pop', 'ロック', 'Ambient', 'Classical'];
  db.transaction(() => {
    for (let id = 1; id <= 10_000; id++) {
      const albumNo = id % 500;
      track.run(
        `a/${id}.flac`,
        30_000_000 + id,
        `Song ${(id * 7919) % 10_000}`,
        `Artist ${albumNo % 300}`,
        `Album ${albumNo}`,
        genres[id % 5]!,
        Date.now() - (id % 730) * dayMs,
      );
      if (id % 2 === 1)
        for (let n = 0; n < (id % 13) + 1; n++)
          play.run(`p${id}-${n}`, id, Date.now() - n * dayMs);
    }
  })();
  db.close();
  const library = openLibrary(file, () => {});
  const rule = (field: SmartQuery['rules'][number]): SmartQuery => ({
    match: 'all',
    rules: [field],
    sort: { by: 'title', desc: false },
    limit: null,
  });
  const smart = [
    library.createSmartPlaylist(
      'よく聴く',
      rule({ field: 'playCount', op: 'atLeast', value: 1 }),
    ),
    library.createSmartPlaylist(
      '最近',
      rule({ field: 'addedAt', op: 'within', days: 365 }),
    ),
    library.createSmartPlaylist(
      'Jazz 以外',
      rule({ field: 'genre', op: 'isNot', value: 'Jazz' }),
    ),
  ];
  await library.close();
  writeFileSync(
    join(dir, 'sync-selection.json'),
    JSON.stringify({ playlists: smart, albums: [] }),
  );

  const page = await launch(dir);
  await openSync(page);
  await album(page, 'Album 0').waitFor();
  await expect
    .poll(() => status(page).first().textContent())
    .toMatch(/^選んだ曲 \d+ 曲/);
  // per check: a click on the first album's box, to the count changing, then the frame after it, then the
  // task after that frame, when its paint is done
  const check = () =>
    page.evaluate(async () => {
      const box = document.querySelector<HTMLElement>(
        'ul[aria-label="アルバム"] [role=checkbox]',
      )!;
      const output = document.querySelector('main output')!;
      const before = output.textContent;
      const started = performance.now();
      box.click();
      while (output.textContent === before)
        await new Promise(requestAnimationFrame);
      const counted = performance.now() - started;
      await new Promise(requestAnimationFrame);
      await new Promise((resolve) => setTimeout(resolve));
      return {
        counted,
        painted: performance.now() - started,
        shown: output.textContent,
      };
    });
  const painted: number[] = [];
  const counted: number[] = [];
  const shown = new Set<string>();
  for (let i = 0; i < 22; i++) {
    const run = await check();
    shown.add(run.shown!);
    if (i >= 2) {
      painted.push(run.painted);
      counted.push(run.counted);
    }
  }
  // the box goes on and off: two totals, the songs of three smart playlists with and without Album 0
  expect(shown.size).toBe(2);
  await shoot(page, 'pr11-sync-10k.png');
  console.log(
    `[perf] sync check to painted, 10,000 songs, 500 albums, 3 smart playlists, 20 runs: ${show(stats(painted))}; count changed ${show(stats(counted))}`,
  );
  expect(stats(painted).max).toBeLessThan(200);
}, 120_000);

test('two albums and a playlist that overlaps one count each song once, against the phone free space, and stay chosen after a restart', async () => {
  const userData = join(work, 'profile');
  let page = await launch(userData);
  await addMusic(page);

  // Song 1, Song 2 (Album 1) and Song 25 (Album 3)
  const ids = await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    const id = (title: string) => tracks.find((t) => t.title === title)!.id;
    return [id('Song 1'), id('Song 2'), id('Song 25')];
  });
  await page.evaluate(
    (ids) => window.tonic.createPlaylist('ドライブ', ids as TrackId[]),
    ids,
  );

  await openSync(page);
  await page.getByText('スマホがまだペアリングされていません').waitFor();
  await album(page, 'Album 1').click();
  await album(page, 'Album 2').click();
  await page.getByRole('checkbox', { name: 'ドライブ' }).click();

  // Album 1 and 2 whole, plus Song 25; Song 1 and 2 once
  const chosen = [...Array(20).keys(), 24];
  const sum = chosen.reduce(
    (total, i) => total + statSync(join(music, fixtureTrack(i).relPath)).size,
    0,
  );
  await expect
    .poll(() => status(page).getAttribute('title'))
    .toBe(`${sum.toLocaleString()} バイト`);
  expect(await status(page).textContent()).toMatch(/^選んだ曲 21 曲・/);
  await shoot(page, 'pr11-sync-chosen.png');

  // a phone pairs, then reports its storage
  const { report } = await pairPhone(page);
  await page.getByText('スマホの空き容量はまだ届いていません').waitFor();

  const free = sum * 4;
  expect(await report(free)).toBe(204);
  await page.getByText(/^e2e phone の空き /).waitFor();
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/（入る量の 25%）$/);
  const meter = page.getByRole('meter', {
    name: 'e2e phone に入る量に対する選んだ曲',
  });
  expect(await meter.evaluate((m: HTMLMeterElement) => m.value / m.max)).toBe(
    sum / free,
  );
  await shoot(page, 'pr11-sync-fits.png');

  expect(await report(sum - 1_000_000)).toBe(204);
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/多く、入りきりません）$/);
  await shoot(page, 'pr11-sync-over.png');
  // the same free space, with 2 MB of the songs on the phone already
  expect(await report(sum - 1_000_000, 2_000_000)).toBe(204);
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/（入る量の \d+%）$/);
  expect(await report(free)).toBe(204);
  await expect
    .poll(() => status(page).textContent())
    .toMatch(/（入る量の 25%）$/);

  // the save waits out a short pause: leave the screen and close, then the choice is back
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  await expect
    .poll(() => existsSync(join(userData, 'sync-selection.json')))
    .toBe(true);
  await app!.close();
  page = await launch(userData);
  await openSync(page);
  await expect
    .poll(() => status(page).getAttribute('title'))
    .toBe(`${sum.toLocaleString()} バイト`);
  for (const name of ['Album 1', 'Album 2'])
    expect(await album(page, name).getAttribute('aria-checked')).toBe('true');
  expect(await album(page, 'Album 3').getAttribute('aria-checked')).toBe(
    'false',
  );
  expect(
    await page
      .getByRole('checkbox', { name: 'ドライブ' })
      .getAttribute('aria-checked'),
  ).toBe('true');
  await page.getByText(/^e2e phone の空き /).waitFor();
  const playlistId = await page.evaluate(
    async () =>
      (await window.tonic.library()).playlists.find(
        (p) => p.name === 'ドライブ',
      )!.id,
  );
  expect(await page.evaluate(() => window.tonic.syncSelection())).toEqual({
    playlists: [playlistId as PlaylistId],
    albums: ['Album 1', 'Album 2'].map((name) =>
      albumKey({ album: name, albumArtist: 'Aoi Hoshino', artist: null }),
    ),
  });
}, 90_000);

test('unchecking an album sends removals, and checking it again withdraws them', async () => {
  const page = await launch(join(work, 'removals'));
  await addMusic(page);
  await openSync(page);
  const phone = await pairPhone(page);
  const first = album(page, 'Album 1');
  await first.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(10);
  const songs = await phone.tracks();
  await first.click();
  await expect
    .poll(async () => (await phone.snapshot()).removed?.length)
    .toBe(30);
  expect((await phone.snapshot()).removed).toEqual(
    expect.arrayContaining(songs.map(({ id, hash }) => ({ id, hash }))),
  );
  await first.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(10);
  const selected = new Set(songs.map(({ id }) => id));
  expect(
    (await phone.snapshot()).removed?.filter(({ id }) => selected.has(id)),
  ).toEqual([]);
});

test('the songs of a deleted playlist stay on the phone until they are unchecked', async () => {
  const page = await launch(join(work, 'deleted'));
  await addMusic(page);
  await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    await window.tonic.createPlaylist(
      'ドライブ',
      tracks.slice(0, 3).map(({ id }) => id),
    );
  });
  await openSync(page);
  const phone = await pairPhone(page);
  await page.getByRole('checkbox', { name: 'ドライブ' }).click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(3);
  const ids = (await phone.tracks()).map(({ id }) => id);

  await nav(page).getByRole('button', { name: 'ドライブ' }).click();
  await page.getByRole('button', { name: '削除', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '削除', exact: true })
    .click();
  await expect.poll(async () => (await phone.snapshot()).playlists).toEqual([]);
  const { tracks, removed } = await phone.snapshot();
  expect(tracks.map(({ id }) => id)).toEqual(ids);
  expect(removed?.filter(({ id }) => ids.includes(id))).toEqual([]);

  await openSync(page);
  const kept = page.getByRole('checkbox', {
    name: '削除したリストの 3 曲',
  });
  await shoot(page, 'pr16-sync-kept.png');
  await kept.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(0);
  await kept.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(3);
});

test('a chosen album stays on the phone when its name is edited', async () => {
  const page = await launch(join(work, 'renamed'));
  await addMusic(page);
  await openSync(page);
  const phone = await pairPhone(page);
  await album(page, 'Album 1').click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(10);
  const ids = (await phone.tracks()).map(({ id }) => id);
  const edit = (name: string) =>
    page.evaluate(
      ([songs, to]) => window.tonic.editTags(songs, { album: to }),
      [ids, name] as const,
    );
  expect(await edit('Album 1 renamed')).toEqual([]);
  try {
    const { removed } = await phone.snapshot();
    expect(removed?.filter(({ id }) => ids.includes(id))).toEqual([]);
    await expect
      .poll(async () => (await phone.tracks()).map((track) => track.album), {
        timeout: 15_000,
      })
      .toEqual(ids.map(() => 'Album 1 renamed'));
  } finally {
    await edit('Album 1');
  }
});

test('a phone lists and downloads every chosen song, the screen follows it, and after a tag edit only that song differs', async () => {
  const sha256 = (data: Uint8Array) =>
    createHash('sha256').update(data).digest('hex');
  const page = await launch(join(work, 'phone'));
  await addMusic(page);
  await openSync(page);
  const log = page.getByRole('region', { name: '同期の記録' });
  await log.getByText('まだ同期していません').waitFor();
  const phone = await pairPhone(page);
  expect(await phone.tracks()).toEqual([]);
  await album(page, 'Album 1').click();
  await album(page, 'Album 2').click();
  // Each song joins once it is hashed.
  await expect
    .poll(async () => (await phone.tracks()).length, { timeout: 15_000 })
    .toBe(20);
  const wanted = await phone.tracks();
  const onDisk = new Map(
    Array.from({ length: 20 }, (_, i) => fixtureTrack(i)).map((track) => [
      track.tags!.title,
      sha256(readFileSync(join(music, track.relPath))),
    ]),
  );
  expect(new Map(wanted.map(({ title, hash }) => [title, hash]))).toEqual(
    onDisk,
  );

  const run: SyncProgress = {
    run: randomUUID(),
    state: 'running',
    done: 0,
    total: wanted.length,
    failed: 0,
    bytes: 0,
  };
  expect(await phone.progress(run)).toBe(204);
  await log.getByText('0 / 20 曲・0.0 MB').waitFor();
  const bar = log.getByRole('progressbar', { name: 'e2e phone の同期' });
  const have = new Map<TrackId, (typeof wanted)[number]['hash']>();
  for (const { id, hash, title } of wanted) {
    const file = await phone.file(id);
    expect(sha256(file)).toBe(onDisk.get(title));
    have.set(id, hash);
    run.done++;
    run.bytes += file.length;
    await phone.progress(run);
    if (run.done === 12) {
      await log.getByText(/^12 \/ 20 曲・\d+\.\d MB$/).waitFor();
      await bar.and(log.locator('[aria-valuenow="12"]')).waitFor();
      await shoot(page, 'pr12a-sync-running.png');
    }
  }
  await phone.progress({ ...run, state: 'done' });
  await log.getByText(/^完了・20 曲・\d+\.\d MB$/).waitFor();
  expect(await bar.count()).toBe(0);
  expect(await phone.report(44e9, run.bytes)).toBe(204);
  await page.getByText(/・Tonic の曲 [0-9.]+ MB/).waitFor();
  await shoot(page, 'pr12a-sync-done.png');

  // edited through the app, so the file, its hash and the list follow
  const edited = wanted.find(({ title }) => title === 'Song 4')!;
  expect(
    await page.evaluate(
      (id) => window.tonic.editTags([id as TrackId], { title: '新しい題' }),
      edited.id,
    ),
  ).toEqual([]);
  await expect
    .poll(async () => (await phone.tracks()).length, { timeout: 15_000 })
    .toBe(20);
  const changed = toDownload(await phone.tracks(), have);
  expect(changed.map(({ id, title }) => [id, title])).toEqual([
    [edited.id, '新しい題'],
  ]);
  expect(sha256(await phone.file(edited.id))).toBe(changed[0]!.hash);

  await phone.progress({
    ...run,
    run: randomUUID(),
    state: 'stopped',
    done: 0,
    total: 1,
    bytes: 100_000,
  });
  await log.getByText('途中で止まりました・0 / 1 曲').waitFor();
  await log.getByRole('button', { name: /前の記録（1 件）/ }).click();
  await log.getByText(/^完了・20 曲・/).waitFor();
  await shoot(page, 'pr12a-sync-stopped.png');
  await phone.progress({
    ...run,
    run: randomUUID(),
    state: 'done',
    done: 0,
    total: 0,
    bytes: 0,
  });
  await log.getByText('完了・変更なし').waitFor();
}, 90_000);
