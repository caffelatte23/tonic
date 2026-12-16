import { expect, test, vi } from 'vitest';

import { createPhoneCovers, lockScreenCover } from './phone-covers';

test('shares one read, serializes different songs and skips abandoned rows', async () => {
  const first = Promise.withResolvers<string>();
  const read = vi.fn<(key: string) => Promise<string>>(async (key) =>
    key === 'a' ? first.promise : key,
  );
  const covers = createPhoneCovers(read);
  const stale = vi.fn<(uri: string) => void>();
  const visible = vi.fn<(uri: string) => void>();
  const done = Promise.withResolvers<string>();
  const recycle = covers.subscribe('a', stale);
  covers.subscribe('a', visible);
  covers.subscribe('b', stale)?.();
  covers.subscribe('c', done.resolve);
  recycle?.();
  expect(read).toHaveBeenCalledTimes(1);
  first.resolve('file:///a.jpg');
  expect(await done.promise).toBe('c');
  expect(read).toHaveBeenCalledTimes(2);
  expect(visible).toHaveBeenCalledWith('file:///a.jpg');
  expect(stale).not.toHaveBeenCalled();
});

test('only missing covers are remembered until the next scan', async () => {
  const read = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
  const covers = createPhoneCovers(read);
  const image = vi.fn<(uri: string) => void>();
  covers.subscribe('a', image);
  const done = Promise.withResolvers<string>();
  read.mockResolvedValue('file:///b.jpg');
  covers.subscribe('b', done.resolve);
  await done.promise;
  covers.subscribe('a', image);
  expect(read).toHaveBeenCalledTimes(2);
  expect(image).not.toHaveBeenCalled();
  covers.scanned();
  read.mockResolvedValue('file:///a.jpg');
  covers.subscribe('a', image);
  await vi.waitFor(() => expect(image).toHaveBeenCalledOnce());
  covers.subscribe('a', image);
  await vi.waitFor(() => expect(image).toHaveBeenCalledTimes(2));
});

test('only the current song can update lock screen artwork', async () => {
  const covers = createPhoneCovers(async (key) => key);
  const watch = lockScreenCover(covers.subscribe);
  const update = vi.fn<(uri: string) => void>();
  watch('old', update);
  watch('current', update);
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith('current'));
  watch('closed', update);
  watch();
  const done = Promise.withResolvers<string>();
  covers.subscribe('last', done.resolve);
  await done.promise;
  expect(update).toHaveBeenCalledOnce();
});
