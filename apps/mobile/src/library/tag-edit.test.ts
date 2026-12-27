import { beforeEach, expect, test, vi } from 'vitest';

import { editTags } from './tag-edit';
import { currentTracks, tagFields, tagChanges, readCover } from './tag-form';

import type { PhoneSong } from './phone-music';

const song: PhoneSong = {
  title: 'A',
  artist: 'One',
  album: 'Album',
  albumArtist: null,
  trackNo: 1,
  discNo: 2,
  year: 2001,
  genre: null,
  durationMs: 10000,
  size: 1,
  id: '1',
  volume: 'sd',
  coverKey: 'a',
  uri: 'first',
  relativePath: 'Music/',
  format: 'mp3',
  dateModified: 1,
  fileName: 'a.mp3',
};
const other = { ...song, artist: 'Two', uri: 'second' };
test('mixed fields stay untouched until typed, including when setting the first value or clearing', () => {
  const form = tagFields([song, other]);
  expect(form.map((field) => field.key)).toEqual([
    'artist',
    'album',
    'albumArtist',
    'discNo',
    'year',
    'genre',
  ]);
  expect(form[0]?.initial).toBeUndefined();
  expect(form[1]?.initial).toBe('Album');
  expect(tagChanges(form, { year: '', album: 'Album' })).toEqual({
    year: null,
  });
  expect(tagChanges(form, { artist: 'One' })).toEqual({ artist: 'One' });
  expect(tagChanges(form, { artist: '' })).toEqual({ artist: '' });
});
test('cover checks actual bytes and rejects oversized picks before loading', async () => {
  const bytes = vi.fn<() => Promise<Uint8Array>>(async () =>
    Uint8Array.of(255, 216, 255),
  );
  await expect(
    readCover({ size: 24 * 1024 * 1024 + 1, bytes }),
  ).rejects.toThrow('24 MB');
  expect(bytes).not.toHaveBeenCalled();
  expect((await readCover({ size: 3, bytes })).mime).toBe('image/jpeg');
  await expect(
    readCover({ size: 2, bytes: async () => Uint8Array.of(1, 2) }),
  ).rejects.toThrow('JPEG');
});
test('PNG is accepted at the limit and checked again when the provider omits the size', async () => {
  const data = new Uint8Array(24 * 1024 * 1024 + 1);
  data.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = data.subarray(0, -1);
  expect(
    (await readCover({ size: png.length, bytes: async () => png })).mime,
  ).toBe('image/png');
  await expect(readCover({ size: 0, bytes: async () => data })).rejects.toThrow(
    '24 MB',
  );
});

vi.mock('react-native', () => ({ Alert: {} }));
vi.mock('@/player/use-player', () => ({ player: { suspend: () => {} } }));
vi.mock('./tag-stream', () => ({ writeCopy: async () => 2 }));
vi.mock('./songs', () => ({
  pendingEdit: () => journal(),
  beginEdit: () => {},
  finishEdit: () => {},
}));
vi.mock('./use-phone-music', () => ({ nativeMusic: () => files }));
const journal = vi.fn<() => Promise<PhoneSong | undefined>>();
const files = {
  inspectEdit: async () => ({ state: 'partial' }),
  allowEdit: vi.fn<(uris: string[]) => Promise<boolean>>(async () => true),
  prepareEdit: vi.fn<() => Promise<string>>(async () => 'old'),
  verifyEdit: async () => 'new',
  commitEdit: vi.fn<() => Promise<void>>(async () => {}),
  rescanEdit: async () => 'first',
  cleanupEdit: vi.fn<() => void>(),
};
beforeEach(() => {
  vi.clearAllMocks();
});

const onDone = vi.fn<() => void>();
function run(
  tracks: PhoneSong[],
  controller = new AbortController(),
  scanned = tracks,
) {
  return editTags(
    {
      phone: { scanned, rescan: async () => ({ songs: [song], selected: [] }) },
      sync: { busy: { current: false }, invalidate: () => {} },
    } as unknown as Parameters<typeof editTags>[0],
    {
      tracks,
      edit: { album: 'B' },
      progress: () => {},
      onDone,
      signal: controller.signal,
    },
  );
}
test('reopens with current tags and writes only surviving URIs with the latest file metadata', async () => {
  const selected = [song, { ...other, genre: 'Old' }];
  const opened = currentTracks(selected, [
    { ...other, genre: 'Rock' },
    { ...song, genre: 'Rock' },
  ]);
  expect(
    tagFields(opened).find((field) => field.key === 'genre')?.initial,
  ).toBe('Rock');
  const latest = { ...song, genre: 'Rock', size: 45, dateModified: 123 };
  await run(opened, undefined, [latest]);
  expect(files.allowEdit).toHaveBeenCalledExactlyOnceWith(['first']);
  expect(files.prepareEdit).toHaveBeenCalledExactlyOnceWith(
    JSON.stringify(latest),
  );
});
test('an empty selection after a rescan never asks for permission', async () => {
  await run([song], undefined, []);
  expect(files.allowEdit).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
});
test('one permission request, cancellation during commit finishes the current song', async () => {
  const controller = new AbortController();
  files.commitEdit.mockImplementationOnce(async () => controller.abort());
  expect(await run([song, other], controller)).toBe(
    '1 曲のタグを書き換えました。1 曲は元のままです。中止しました。',
  );
  expect(onDone).toHaveBeenCalledOnce();
  expect(files.allowEdit).toHaveBeenCalledExactlyOnceWith(['first', 'second']);
  expect(files.prepareEdit).toHaveBeenCalledTimes(1);
});
test('refusal leaves all files alone', async () => {
  files.allowEdit.mockResolvedValueOnce(false);
  expect(await run([song, other])).toBe(
    '許可されなかったため、書き換えませんでした。',
  );
  expect(onDone).not.toHaveBeenCalled();
  expect(files.prepareEdit).not.toHaveBeenCalled();
});
test('counts successes and groups failures by reason', async () => {
  files.prepareEdit.mockRejectedValueOnce(Error('ENOSPC'));
  expect(
    await run([
      other,
      { ...song, uri: 'third', format: 'wav' },
      { ...song, uri: 'fourth', fileName: null },
      song,
    ]),
  ).toBe(
    '1 曲のタグを書き換えました。3 曲は元のままです。空き容量が足りません。この形式は書き換えられません。ファイルが変わっていました。',
  );
});

test('a partial file keeps its recovery copies and stops the batch', async () => {
  journal
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce(song)
    .mockResolvedValueOnce(song);
  files.commitEdit.mockRejectedValueOnce(Error('interrupted'));
  expect(await run([song, other])).toBe(
    '1 曲は元のままです。書き換えの確認が終わっていません。次回起動時に再確認します。',
  );
  expect(files.cleanupEdit).not.toHaveBeenCalled();
  expect(files.prepareEdit).toHaveBeenCalledTimes(1);
});
