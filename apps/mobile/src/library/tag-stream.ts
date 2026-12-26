import { Buffer } from 'buffer';

import { writeAndVerifyTags, type FileTagEdit } from '@tonic/core/tag-write';

import type { nativeMusic } from './use-phone-music';
import type { IStream } from 'node-taglib-sharp';

export async function writeCopy(
  files: Pick<
    ReturnType<typeof nativeMusic>,
    'readCopy' | 'writeCopy' | 'truncateCopy'
  >,
  name: string,
  format: Parameters<typeof writeAndVerifyTags>[1],
  length: number,
  edit: FileTagEdit,
) {
  Object.assign(globalThis, { Buffer });
  const { parseBlob } = await import('music-metadata');
  function stream(canWrite: boolean): IStream {
    return {
      canWrite,
      position: 0,
      get length() {
        return length;
      },
      close() {},
      seek(offset, origin) {
        this.position =
          offset + (origin === 1 ? this.position : origin === 2 ? length : 0);
      },
      read(buffer, offset, count) {
        const size = Math.max(0, Math.min(count, length - this.position));
        if (size) buffer.set(files.readCopy(this.position, size), offset);
        this.position += size;
        return size;
      },
      write(buffer, offset, count) {
        if (!canWrite) throw Error('read only');
        const bytes =
          buffer instanceof Uint8Array ? buffer : buffer.toByteArray();
        files.writeCopy(this.position, bytes.slice(offset, offset + count));
        this.position += count;
        length = Math.max(length, this.position);
        return count;
      },
      setLength(size) {
        if (!canWrite) throw Error('read only');
        files.truncateCopy(size);
        length = size;
      },
    };
  }
  const file = {
    name,
    get readStream() {
      return stream(false);
    },
    get writeStream() {
      return stream(true);
    },
    closeStream(s: IStream) {
      s.close();
    },
  };
  // strtok3 only needs random slices. Keep the whole song out of the JS heap.
  const type = {
    mp3: 'audio/mpeg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    opus: 'audio/ogg',
    ogg: 'audio/ogg',
  }[format];
  await writeAndVerifyTags(file, format, name, edit, () =>
    parseBlob({
      size: length,
      type,
      slice(start: number, end: number) {
        return {
          arrayBuffer: async () => files.readCopy(start, end - start).buffer,
        };
      },
    } as Blob),
  );
  return length;
}
