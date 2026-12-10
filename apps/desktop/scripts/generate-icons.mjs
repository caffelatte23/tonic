import { readFile, writeFile } from 'node:fs/promises';

import { app, BrowserWindow } from 'electron';

const desktop = new URL('../resources/icon/', import.meta.url);
const mobile = new URL('../../mobile/assets/images/', import.meta.url);
// [folder, file, width, height, layer]
const outputs = [
  [desktop, 'icon.png', 1024, 1024, 'tile'],
  [mobile, 'icon.png', 1024, 1024, 'square'],
  [mobile, 'android-icon-foreground.png', 512, 512, 'mark'],
  [mobile, 'android-icon-background.png', 512, 512, 'background'],
  [mobile, 'android-icon-monochrome.png', 432, 432, 'monochrome'],
  [mobile, 'splash-icon.png', 228, 213, 'splash'],
  [mobile, 'splash-icon-dark.png', 228, 213, 'splash-dark'],
];

// Runs in the page. icon-source.png is a dark mark on a white square.
async function render(source, width, height, layer) {
  const image = new Image();
  image.src = `data:image/png;base64,${source}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (layer === 'background' || layer === 'square' || layer === 'tile') {
    context.fillStyle = '#FFFFFF';
    context.beginPath();
    // the PC icon is a rounded tile with clear corners
    context.roundRect(0, 0, width, height, layer === 'tile' ? width * 0.22 : 0);
    context.fill();
    if (layer === 'background')
      return canvas.toDataURL('image/png').split(',')[1];
  }

  // Turn the dark mark into an alpha mask and find its bounds.
  const n = image.naturalWidth;
  const src = document.createElement('canvas');
  src.width = n;
  src.height = n;
  const sc = src.getContext('2d');
  sc.drawImage(image, 0, 0);
  const pixels = sc.getImageData(0, 0, n, n);
  const d = pixels.data;
  const color = layer === 'monochrome' || layer === 'splash-dark' ? 255 : 0x22;
  let [left, top, right, bottom] = [n, n, 0, 0];
  for (let i = 0; i < n * n; i++) {
    const lum = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    // anti-aliased edges: white (>=235) is clear, dark (<=60) is solid
    const alpha = Math.round(Math.min(1, Math.max(0, (235 - lum) / 175)) * 255);
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = color;
    d[i * 4 + 3] = alpha;
    if (alpha > 8) {
      const x = i % n;
      const y = Math.floor(i / n);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right <= left) throw new Error('icon-source.png has no dark mark');
  sc.putImageData(pixels, 0, 0);

  // The mark's diagonal as a share of the side. Adaptive icons keep the mark
  // inside the center circle (radius 33% of the side), so they use 0.6.
  const fit =
    { tile: 0.8, square: 0.8, splash: 0.96, 'splash-dark': 0.96 }[layer] ?? 0.6;
  const size = Math.min(width, height);
  const w = right - left + 1;
  const h = bottom - top + 1;
  const scale = (size * fit) / Math.hypot(w, h);
  context.drawImage(
    src,
    left,
    top,
    w,
    h,
    (width - w * scale) / 2,
    (height - h * scale) / 2,
    w * scale,
    h * scale,
  );
  return canvas.toDataURL('image/png').split(',')[1];
}

async function generate() {
  const source = (await readFile(new URL('icon-source.png', desktop))).toString(
    'base64',
  );
  const sizes = outputs.map(([, , width, height, layer]) => [
    width,
    height,
    layer,
  ]);
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const pngs = await window.webContents.executeJavaScript(
    `Promise.all(${JSON.stringify(sizes)}.map(args => (${render})(${JSON.stringify(source)}, ...args)))`,
  );
  await Promise.all(
    outputs.map(([directory, name], index) =>
      writeFile(new URL(name, directory), Buffer.from(pngs[index], 'base64')),
    ),
  );
}

app
  .whenReady()
  .then(generate)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
