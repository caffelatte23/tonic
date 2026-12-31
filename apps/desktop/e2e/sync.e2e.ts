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
import { importWelcomeFolder } from './welcome.ts';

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

async function launch(userData: string, folder = music): Promise<Page> {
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
  }, folder);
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
    .getByRole('list', { name: '同期する内容' })
    .getByRole('checkbox', { name: new RegExp(`^${name}(?![0-9])`) });
const qr = (page: Page) =>
  page.getByRole('img', { name: 'ペアリング用のQRコード' });
const status = (page: Page) => page.getByRole('main').locator('output');

/** The folder button picks `music`; resolves once its 30 songs are in. */
async function addMusic(page: Page) {
  await importWelcomeFolder(page);
  // the song table draws only the rows in view, so count what main has
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.tonic.library()).tracks.length),
    )
    .toBe(30);
}

test('one compilation keeps raw tags and old album selections across two discs', async () => {
  const folder = join(work, 'compilation');
  const dir = join(work, 'grouped');
  mkdirSync(dir);
  const albumName = 'Festival';
  const guests = Array.from({ length: 27 }, (_, i) => 'Guest ' + i);
  await makeFixtureLibrary(folder, {
    count: 27,
    seconds: 2,
    plan: (i) => ({
      ext: 'flac',
      relPath: 'CD' + (i < 14 ? 1 : 2) + '/' + i + '.flac',
      tags: {
        title: 'Song ' + i,
        album: albumName,
        artist: guests[i]!,
        track: String((i % 14) + 1),
      },
    }),
  });
  writeFileSync(
    join(dir, 'sync-selection.json'),
    JSON.stringify({
      playlists: [],
      albums: [
        albumKey({ album: albumName, artist: guests[0]!, albumArtist: null }),
      ],
    }),
  );
  const page = await launch(dir, folder);

  await importWelcomeFolder(page);
  const rows = () =>
    page.evaluate(async () => (await window.tonic.library()).tracks);
  await expect.poll(async () => (await rows()).length).toBe(27);
  await nav(page).getByText('アルバム', { exact: true }).click();
  const buttons = page
    .getByRole('list', { name: 'アルバム' })
    .getByRole('button');
  await expect.poll(() => buttons.count()).toBe(1);
  await buttons.first().click();
  const table = page.getByRole('table', { name: albumName });
  await table.getByText('Song 0', { exact: true }).waitFor();
  expect(
    await table
      .locator('tbody tr')
      .nth(1)
      .getByText('Song 1', { exact: true })
      .count(),
  ).toBe(1);
  await page
    .getByRole('button', { name: 'アルバムのタグ編集', exact: true })
    .click();
  const editor = page.getByRole('form', { name: 'タグを編集' });
  expect(await editor.getByLabel('アルバムアーティスト').inputValue()).toBe('');
  await editor.getByLabel('年', { exact: true }).fill('2020');
  await editor.getByRole('button', { name: '保存' }).click();
  await editor.waitFor({ state: 'hidden' });
  expect(
    (await rows()).every(
      (t) => t.year === 2020 && t.albumArtist === null && t.discNo === null,
    ),
  ).toBe(true);
  const { snapshot, tracks, file } = await pairPhone(page);
  await openSync(page);
  const box = album(page, albumName);
  await expect.poll(() => box.getAttribute('aria-checked')).toBe('mixed');
  const held = (await rows()).find((t) => t.artist === guests[14])!;
  const result = await snapshot([held.id]);
  expect(result.tracks).toMatchObject([
    { albumArtist: '複数のアーティスト', discNo: 1, albumTrackCount: 27 },
  ]);
  expect(result.metadataOnly).toMatchObject([
    { albumArtist: '複数のアーティスト', discNo: 2 },
  ]);
  const first = result.tracks[0]!;
  expect(first.hash).toBe(
    createHash('sha256')
      .update(await file(first.id))
      .digest('hex'),
  );
  await box.click();
  await expect.poll(async () => (await tracks()).length).toBe(27);
  // the first disc's 01 and a second 01 with its own album artist split the album
  const ids = (await rows()).filter((t) => t.artist === guests[1]);
  await page.evaluate(
    ([id]) => window.tonic.editTags([id!], { albumArtist: 'Host', trackNo: 1 }),
    ids.map(({ id }) => id),
  );
  await expect
    .poll(async () => (await rows()).some((t) => t.derivedAlbumArtist))
    .toBe(false);
  expect(await tracks()).toHaveLength(27);
  await page.evaluate(
    ([id]) => window.tonic.editTags([id!], { albumArtist: '', trackNo: 2 }),
    ids.map(({ id }) => id),
  );
  await expect
    .poll(async () => (await rows()).every((t) => t.derivedAlbumArtist))
    .toBe(true);
  await box.click();
  await expect.poll(tracks).toEqual([]);
  await app!.close();
  app = undefined;
  const albums = guests.map((artist) =>
    albumKey({ album: albumName, artist, albumArtist: null }),
  );
  writeFileSync(
    join(dir, 'sync-selection.json'),
    JSON.stringify({ playlists: [], albums }),
  );
  const reopened = await launch(dir, folder);
  await openSync(reopened);
  const all = album(reopened, albumName);
  await expect.poll(() => all.getAttribute('aria-checked')).toBe('true');
  await all.click();
  await expect
    .poll(() => status(reopened).first().textContent())
    .toContain('選んだ曲 0 曲');
});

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
  const send = (path: string, body: unknown) =>
    fetch(`${base}/${path}`, {
      method: 'POST',
      headers: { ...headers, ...json },
      body: JSON.stringify(body),
    });
  const post = (path: string, body: unknown) =>
    send(path, body).then((r) => r.status);
  const snapshot = async (heldTrackIds: TrackId[] = []) =>
    parseTrackList(await (await send('tracks', { heldTrackIds })).json())!;
  return {
    snapshot,
    base,
    headers,
    send,
    tracks: async () => (await snapshot()).tracks,
    file: async (id: TrackId) => (await get(`files/${id}`)).bytes(),
    report: (freeBytes: number, songBytes?: number) =>
      post('storage', {
        freeBytes,
        totalBytes: 128e9,
        songBytes,
      } satisfies Partial<PhoneStorage>),
    progress: (progress: SyncProgress) => post('progress', progress),
    status: () => post('tracks', { heldTrackIds: [] }),
  };
}

type Stats = { median: number; max: number };
const stats = (ms: number[]): Stats => {
  const sorted = ms.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, max: sorted.at(-1)! };
};
const show = ({ median, max }: Stats) =>
  `p50 ${median.toFixed(1)} ms, max ${max.toFixed(1)} ms`;

test('in a 5,075-song library with 507 albums and three smart playlists chosen, a check is painted in under 100 ms', async () => {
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
    for (let id = 1; id <= 5_075; id++) {
      const albumNo = id % 507;
      track.run(
        `a/${id}.flac`,
        30_000_000 + id,
        `Song ${(id * 7919) % 5_075}`,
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
  await pairPhone(page);
  await openSync(page);
  await album(page, 'Album 0').waitFor();
  await expect
    .poll(() => status(page).first().textContent())
    .toMatch(/^選んだ曲 \d+ 曲/);
  // per check: a click on the first album's box, to the count changing, then the frame after it, then the
  // task after that frame, when its paint is done
  const check = () =>
    page.evaluate(async () => {
      const box = [
        ...document.querySelectorAll('ul[aria-label="同期する内容"] label'),
      ]
        .find((row) => row.textContent!.startsWith('Album 0アルバム'))!
        .querySelector<HTMLElement>('[role=checkbox]')!;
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
    `[perf] sync check to painted, 5,075 songs, 507 albums, 3 smart playlists, 20 runs: ${show(stats(painted))}; count changed ${show(stats(counted))}`,
  );
  expect(stats(painted).max).toBeLessThan(100);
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
  // nothing to choose until a phone pairs
  await qr(page).waitFor();
  const { report, progress } = await pairPhone(page);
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

  // the paired phone has not reported its storage yet
  await page.getByText('スマホの空き容量はまだ届いていません').waitFor();

  const free = sum * 4;
  expect(await report(free)).toBe(204);
  const fits = page.getByText('選んだ内容は、スマホの空きに収まります。');
  await fits.waitFor();
  await shoot(page, 'pr11-sync-fits.png');

  expect(await report(sum - 1_000_000)).toBe(204);
  await page
    .getByText('選んだ内容には、スマホの空きが 1.0 MB 足りません。')
    .waitFor();
  await shoot(page, 'pr11-sync-over.png');
  // the same free space, with 2 MB of the songs on the phone already
  expect(await report(sum - 1_000_000, 2_000_000)).toBe(204);
  await fits.waitFor();
  expect(await report(free)).toBe(204);
  // a sync the phone finished shows its time in 「次の同期」
  const nextSync = page.getByRole('complementary', { name: '次の同期' });
  await nextSync.getByText('まだ同期していません。').waitFor();
  const run = { run: randomUUID(), done: 21, total: 21, failed: 0, bytes: sum };
  const stopped = { done: 0, total: run.total, failed: 0, bytes: 0 };
  expect(
    await progress({ ...stopped, run: randomUUID(), state: 'stopped' }),
  ).toBe(204);
  await nextSync.getByText(/スマホの空きが足りなかったためです。/).waitFor();
  expect(
    await progress({ ...stopped, run: randomUUID(), state: 'cancelled' }),
  ).toBe(204);
  await nextSync.getByText(/スマホで中止しました。/).waitFor();
  expect(await progress({ ...run, state: 'done' })).toBe(204);
  await nextSync.getByText(/^前回は.+に同期しました。$/).waitFor();
  await fits.waitFor();
  const resize = (size: readonly [number, number]) =>
    app!.evaluate(({ BrowserWindow }, [width, height]) => {
      BrowserWindow.getAllWindows()[0]!.setContentSize(width, height);
    }, size);
  // a narrow, short window still has room for at least four rows (52 px each) of the list
  await resize([800, 640]);
  await expect
    .poll(() =>
      page.getByRole('list', { name: '同期する内容' }).evaluate((list) => {
        const box = list.getBoundingClientRect();
        return Math.min(box.bottom, innerHeight) - box.top;
      }),
    )
    .toBeGreaterThanOrEqual(4 * 52);
  if (screenshotDir) {
    const setTheme = async (theme: string) => {
      await nav(page).getByRole('button', { name: '設定' }).click();
      await page.getByText(theme, { exact: true }).click();
      await openSync(page);
      await fits.waitFor();
    };
    await resize([1440, 900]);
    await setTheme('ダーク');
    await shoot(page, 'd-06b-dark-1440x900.png');
    await resize([800, 640]);
    await shoot(page, 'd-06b-dark-800x640.png');
    await resize([1440, 900]);
    await setTheme('白黒');
    await shoot(page, 'd-06b-mono-1440x900.png');
    await setTheme('Windowsの設定に合わせる');
  }

  // the save waits out a short pause: leave the screen and close, then the choice is back
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  await expect
    .poll(() => existsSync(join(userData, 'sync-selection.json')))
    .toBe(true);
  await app!.close();
  // opening and leaving the screen without a check must not touch the saved choice
  const saved = readFileSync(join(userData, 'sync-selection.json'));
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
  await page.getByText('選んだ内容は、スマホの空きに収まります。').waitFor();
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
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  // a round trip after any write the screen could have sent
  await page.evaluate(() => window.tonic.syncSelection());
  expect(readFileSync(join(userData, 'sync-selection.json'))).toEqual(saved);
}, 90_000);

test('unchecking an album keeps held songs eligible for tag updates', async () => {
  const page = await launch(join(work, 'deselected'));
  await addMusic(page);
  // paired before 「スマホ」 opens, whose own code would replace this one
  const phone = await pairPhone(page);
  await openSync(page);
  const first = album(page, 'Album 1');
  await first.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(10);
  const songs = await phone.tracks();
  const held = songs[0]!;
  const heldTrackIds = [held.id];
  await first.click();
  await expect
    .poll(async () => (await phone.snapshot(heldTrackIds)).tracks)
    .toEqual([]);
  expect((await phone.snapshot(heldTrackIds)).metadataOnly).toEqual([held]);
  const edit = (title: string) =>
    page.evaluate(
      ([id, name]) => window.tonic.editTags([id], { title: name }),
      [held.id, title] as const,
    );
  expect(await edit('Edited while deselected')).toEqual([]);
  try {
    const changed = await phone.snapshot(heldTrackIds);
    expect(changed.tracks).toEqual([]);
    expect(changed.metadataOnly).toMatchObject([
      { id: held.id, title: 'Edited while deselected' },
    ]);
    expect(changed.metadataOnly?.[0]?.hash).not.toBe(held.hash);
  } finally {
    await edit(held.title);
  }
  await first.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(10);
  expect((await phone.snapshot(heldTrackIds)).metadataOnly).toEqual([]);
});

test('the songs of a deleted playlist stay selected until they are unchecked', async () => {
  const page = await launch(join(work, 'deleted'));
  await addMusic(page);
  await page.evaluate(async () => {
    const { tracks } = await window.tonic.library();
    await window.tonic.createPlaylist(
      'ドライブ',
      tracks.slice(0, 3).map(({ id }) => id),
    );
  });
  // paired before 「スマホ」 opens, whose own code would replace this one
  const phone = await pairPhone(page);
  await openSync(page);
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
  const { tracks, metadataOnly } = await phone.snapshot(ids);
  expect(tracks.map(({ id }) => id)).toEqual(ids);
  expect(metadataOnly).toEqual([]);

  await openSync(page);
  const kept = page.getByRole('checkbox', {
    name: '削除したリストの 3 曲',
  });
  await shoot(page, 'pr16-sync-kept.png');
  await kept.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(0);
  expect((await phone.snapshot(ids)).metadataOnly?.map(({ id }) => id)).toEqual(
    ids,
  );
  await kept.click();
  await expect.poll(async () => (await phone.tracks()).length).toBe(3);
});

test('a chosen album stays on the phone when its name is edited', async () => {
  const page = await launch(join(work, 'renamed'));
  await addMusic(page);
  // paired before 「スマホ」 opens, whose own code would replace this one
  const phone = await pairPhone(page);
  await openSync(page);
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
    await expect
      .poll(async () => (await phone.tracks()).map((track) => track.album), {
        timeout: 15_000,
      })
      .toEqual(ids.map(() => 'Album 1 renamed'));
  } finally {
    await edit('Album 1');
  }
});

test('a phone lists and downloads every chosen song, and after a tag edit only that song differs', async () => {
  const sha256 = (data: Uint8Array) =>
    createHash('sha256').update(data).digest('hex');
  const page = await launch(join(work, 'phone'));
  await addMusic(page);
  // paired before 「スマホ」 opens, whose own code would replace this one
  const phone = await pairPhone(page);
  await openSync(page);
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
  const nextSync = page.getByRole('complementary', { name: '次の同期' });
  await nextSync.getByText('同期しています。0 / 20 曲・0.0 MB').waitFor();
  const have = new Map<TrackId, (typeof wanted)[number]['hash']>();
  for (const { id, hash, title } of wanted) {
    const file = await phone.file(id);
    expect(sha256(file)).toBe(onDisk.get(title));
    have.set(id, hash);
    run.done++;
    run.bytes += file.length;
    await phone.progress(run);
  }
  await phone.progress({ ...run, state: 'done' });
  await nextSync.getByText(/^前回は.+に同期しました。$/).waitFor();
  expect(await phone.report(44e9, run.bytes)).toBe(204);
  await page.getByText('選んだ内容は、スマホの空きに収まります。').waitFor();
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
}, 90_000);

test('unpairing in 設定 and pairing again leaves the sync choice as it was, and the new phone keeps every song', async () => {
  const userData = join(work, 'repair');
  const page = await launch(userData);
  await addMusic(page);
  await openSync(page);
  await qr(page).waitFor();
  await page.getByText('未接続', { exact: true }).first().waitFor();
  const first = await pairPhone(page);
  await album(page, 'Album 1').click();
  await expect.poll(async () => (await first.tracks()).length).toBe(10);
  const ids = (await first.tracks()).map(({ id }) => id);
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  const file = join(userData, 'sync-selection.json');
  await expect.poll(() => existsSync(file)).toBe(true);
  const saved = readFileSync(file);

  await nav(page).getByRole('button', { name: '設定' }).click();
  await page.getByText('ペアリング済み：e2e phone').waitFor();
  await shoot(page, 'd-06c-settings-paired.png');
  await page.getByRole('button', { name: 'ペアリングを解除' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '解除', exact: true })
    .click();
  await page
    .getByText('ペアリングしているスマホはありません', { exact: false })
    .waitFor();
  expect(await first.status()).toBe(401);

  await openSync(page);
  await qr(page).waitFor();
  if (screenshotDir) {
    const resize = (width: number, height: number) =>
      app!.evaluate(
        ({ BrowserWindow }, [w, h]) => {
          BrowserWindow.getAllWindows()[0]!.setContentSize(w!, h!);
        },
        [width, height],
      );
    const setTheme = async (theme: string) => {
      await nav(page).getByRole('button', { name: '設定' }).click();
      await page.getByText(theme, { exact: true }).click();
      await openSync(page);
      await qr(page).waitFor();
    };
    await resize(1440, 900);
    await setTheme('ダーク');
    await shoot(page, 'd-06c-dark-1440x900.png');
    await resize(800, 640);
    await shoot(page, 'd-06c-dark-800x640.png');
    await resize(1440, 900);
    await setTheme('白黒');
    await shoot(page, 'd-06c-mono-1440x900.png');
    await setTheme('Windowsの設定に合わせる');
  }

  const second = await pairPhone(page);
  expect(await album(page, 'Album 1').getAttribute('aria-checked')).toBe(
    'true',
  );
  const { tracks } = await second.snapshot();
  expect(tracks.map(({ id }) => id).toSorted()).toEqual(ids.toSorted());
  await nav(page).getByRole('button', { name: '曲', exact: true }).click();
  // a round trip after any write the screens could have sent
  await page.evaluate(() => window.tonic.syncSelection());
  expect(readFileSync(file)).toEqual(saved);
}, 90_000);

test('phone upload enters the watched library and stops being offered', async () => {
  const folder = join(work, 'incoming');
  await makeFixtureLibrary(folder, { count: 1, seconds: 2 });
  const page = await launch(join(work, 'upload-user'), folder);
  await importWelcomeFolder(page);
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.tonic.library()).tracks.length),
    )
    .toBe(1);
  const { base, headers, send } = await pairPhone(page);
  const { tags, relPath, ext } = fixtureTrack(2);
  if (!tags) throw new Error();
  const song = {
    title: tags.title,
    artist: tags.artist,
    album: tags.album,
    albumArtist: tags.album_artist,
    trackNo: 3,
    discNo: 1,
    durationMs: 2000,
  };
  const missing = async () => (await send('phone-tracks', [song])).json();
  expect(await missing()).toEqual([true]);
  const body = readFileSync(join(music, relPath));
  const meta = encodeURIComponent(
    JSON.stringify({ ...song, fileName: '曲.' + ext, size: body.length }),
  );
  const upload = () =>
    fetch(base + '/upload', {
      method: 'POST',
      headers: { ...headers, 'x-tonic-song': meta },
      body,
    });
  const sent = await upload();
  expect(sent.status).toBe(200);
  expect(await sent.json()).toEqual({ id: expect.any(Number) });
  await expect.poll(missing, { timeout: 15000 }).toEqual([false]);
  expect(
    readFileSync(
      join(folder, 'スマホから', tags.album_artist!, tags.album!, '曲.' + ext),
    ),
  ).toEqual(body);
});

test('a phone playlist joins a fresh selection on the first sync', async () => {
  const page = await launch(join(work, 'drafts'));
  await addMusic(page);
  const phone = await pairPhone(page);
  await openSync(page);
  const draft = { id: randomUUID(), name: '朝の散歩', songs: [] };
  const send = async () => (await phone.send('phone-playlist', draft)).json();
  const receipt = await send();
  expect(receipt).toMatchObject({ dropped: 0 });
  expect(await send()).toEqual(receipt);
  expect((await phone.snapshot()).playlists).toMatchObject([
    { name: draft.name, trackIds: [] },
  ]);
  await page.getByText(draft.name).first().waitFor({ timeout: 5000 });
});

test('a phone edit joins the PC playlist once and shows on the PC', async () => {
  const page = await launch(join(work, 'playlist-edits'));
  await addMusic(page);
  const phone = await pairPhone(page);
  const { playlistId, before, added, native } = await page.evaluate(
    async () => {
      const [a, b, c, d] = (await window.tonic.library()).tracks;
      const before = [a!.id, b!.id];
      const playlistId = await window.tonic.createPlaylist('夜の散歩', before);
      return { playlistId, before, added: c!.id, native: d! };
    },
  );
  const edit = {
    id: randomUUID(),
    playlistId,
    before,
    after: [
      before[1],
      added,
      { ...native, id: undefined },
      { ...native, id: undefined, title: 'PC にない曲' },
    ],
  };
  const send = async () => (await phone.send('playlist-edit', edit)).json();
  const songs = () =>
    page.evaluate(
      async (id) =>
        (await window.tonic.library()).playlists.find((p) => p.id === id)
          ?.trackIds,
      playlistId,
    );
  expect(await send()).toEqual({ applied: true, dropped: 1 });
  expect(await songs()).toEqual([before[1], added, native.id]);
  await page.evaluate(
    ([id, song]) => window.tonic.setPlaylistTracks(id!, [song!]),
    [playlistId, before[1]] as never[],
  );
  expect(await send()).toEqual({ applied: true, dropped: 1 });
  expect(await songs()).toEqual([before[1]]);
});
