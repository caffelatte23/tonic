import { readFile, writeFile } from 'node:fs/promises';

import { app, BrowserWindow } from 'electron';

const desktop = new URL('../resources/icon/', import.meta.url);
const mobile = new URL('../../mobile/assets/images/', import.meta.url);
const outputs = [
  [desktop, 'icon.png', 1024, 1024, 'full'],
  [mobile, 'icon.png', 1024, 1024, 'full'],
  [mobile, 'android-icon-foreground.png', 512, 512, 'mark'],
  [mobile, 'android-icon-background.png', 512, 512, 'background'],
  [mobile, 'android-icon-monochrome.png', 432, 432, 'monochrome'],
  [mobile, 'splash-icon.png', 228, 213, 'splash'],
];

async function render(svg, width, height, layer) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const backplate = doc.getElementById('backplate');
  const control = doc.getElementById('control');
  if (!backplate || !control)
    throw new Error('icon.svg needs a backplate and a control');

  if (layer === 'background') {
    backplate.replaceChildren(doc.getElementById('background'));
    control.remove();
  } else if (layer !== 'full') {
    backplate.remove();
    // The control is centered at (508, 488) with radius 216 in icon.svg.
    doc.documentElement.setAttribute(
      'viewBox',
      layer === 'splash' ? '278 258 460 460' : '168 148 680 680',
    );
    if (layer === 'monochrome') {
      doc.getElementById('control-surface').remove();
      const progress = doc.getElementById('progress');
      const play = doc.getElementById('play');
      progress.setAttribute('stroke', '#FFFFFF');
      progress.removeAttribute('filter');
      play.setAttribute('fill', '#FFFFFF');
      play.removeAttribute('stroke');
      play.removeAttribute('filter');
    }
  }

  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(doc))}`;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const size = Math.min(width, height);
  context.drawImage(image, (width - size) / 2, (height - size) / 2, size, size);

  if (layer === 'mark' || layer === 'monochrome') {
    const { data } = context.getImageData(0, 0, size, size);
    const center = size / 2;
    const safeRadius = size * 0.33;
    if (!data.some((alpha, index) => index % 4 === 3 && alpha > 0)) {
      throw new Error('The adaptive icon mark is empty');
    }
    for (let pixel = 0; pixel < size * size; pixel++) {
      if (!data[pixel * 4 + 3]) continue;
      const dx = (pixel % size) + 0.5 - center;
      const dy = Math.floor(pixel / size) + 0.5 - center;
      if (Math.hypot(dx, dy) > safeRadius)
        throw new Error('Mark exceeds the adaptive icon safe area');
    }
  }

  return canvas.toDataURL('image/png').split(',')[1];
}

async function generate() {
  const svg = await readFile(new URL('icon.svg', desktop), 'utf8');
  const sizes = outputs.map(([, , width, height, layer]) => [
    width,
    height,
    layer,
  ]);
  const window = new BrowserWindow({ show: false });
  await window.loadURL('about:blank');
  const pngs = await window.webContents.executeJavaScript(
    `Promise.all(${JSON.stringify(sizes)}.map(args => (${render})(${JSON.stringify(svg)}, ...args)))`,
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
