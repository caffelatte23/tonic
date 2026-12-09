import { ipcRenderer, nativeImage, type NativeImage } from 'electron';

function shrink(image: NativeImage, size: number) {
  const { width, height } = image.getSize();
  if (Math.max(width, height) <= size) return image;
  return image.resize({
    ...(width >= height ? { width: size } : { height: size }),
    quality: 'good',
  });
}

function dominantColor(image: NativeImage) {
  const pixels = shrink(image, 16).toBitmap();
  const counts = new Map<number, number>();
  let color = 0;
  let most = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels.readUInt8(i + 3) < 128) continue;
    // NativeImage bitmaps on Windows are BGRA. Group nearby colors in 32-value buckets.
    const bucket = pixels.readUIntLE(i, 3) & 0xe0e0e0;
    const count = (counts.get(bucket) ?? 0) + 1;
    counts.set(bucket, count);
    if (count > most) {
      most = count;
      color = pixels.readUIntLE(i, 3);
    }
  }
  return `#${color.toString(16).padStart(6, '0')}`;
}

export type EncodedCover = {
  color: string;
  small: Uint8Array;
  large: Uint8Array;
};

function encode(data: Uint8Array): EncodedCover | null {
  const image = nativeImage.createFromBuffer(Buffer.from(data));
  if (image.isEmpty()) return null;
  const resized = shrink(image, 480);
  const small = resized.toJPEG(85);
  const large = shrink(image, 1080).toJPEG(85);
  return small.length && large.length
    ? { color: dominantColor(resized), small, large }
    : null;
}

ipcRenderer.on('cover:encode', (_event, data: Uint8Array) => {
  let result: EncodedCover | null = null;
  try {
    result = encode(data);
  } catch {
    // A malformed image should not interrupt the scan.
  }
  ipcRenderer.send('cover:encoded', result);
});
