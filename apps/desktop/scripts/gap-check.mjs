// Live gapless check of the real player: plays the PoC test tone through createPlayer, once as one file and
// once split in three, with mpv writing what it plays to a WAV (--ao=pcm, faster than real time), then
// compares them. Pass: no silence anywhere in the split run, and its length is what the three files give
// when each is played alone, so the joins add or drop nothing. The single file's length is printed beside it:
// a lossy file can decode a few samples short on its own, which is the file and not the queue.
//   node apps/desktop/scripts/gap-check.mjs [workdir]
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  analyze,
  formats,
  makeTone,
  readWav,
  report,
} from '../../../scripts/analyze-gap.mjs';
import { createPlayer } from '../src/main/player/player.ts';

const binary = join(import.meta.dirname, '..', 'resources', 'mpv', 'mpv.exe');
const work = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'tonic-gap-'));
// the player lets mpv close its output right after the end, which writes the WAV's header
process.env.TONIC_CLOSE_DELAY_MS = '1';

/** Plays `files` in order through the player and returns what mpv wrote. */
async function record(files, out) {
  let resolveDone;
  const done = new Promise((resolve) => (resolveDone = resolve));
  let started = false;
  const player = createPlayer({
    binary,
    pathOf: (id) => files[id],
    args: ['--ao=pcm', `--ao-pcm-file=${out}`],
    onView: (view) => {
      if (view.error) console.error(view.error);
      // the last song stops paused at its end, or the queue empties when a file fails
      if (started && (view.paused || view.trackId === null)) resolveDone();
      else if (view.trackId !== null) started = true;
    },
  });
  await player.play(
    files.map((_, i) => i),
    0,
  );
  await done;
  // the close delay, then mpv closes the output and writes the last buffers
  await new Promise((resolve) => setTimeout(resolve, 300));
  player.quit();
  return analyze(readWav(await readFile(out)));
}

await makeTone(work);
let failed = false;
for (const ext of Object.keys(formats)) {
  const dir = join(work, ext);
  const single = await record(
    [join(dir, `full.${ext}`)],
    join(dir, 'single.wav'),
  );
  const parts = [1, 2, 3].map((i) => join(dir, `part${i}.${ext}`));
  const split = await record(parts, join(dir, 'split.wav'));
  let alone = 0;
  for (const [i, part] of parts.entries()) {
    alone += (await record([part], join(dir, `alone${i + 1}.wav`))).seconds;
  }
  const ms = (seconds) => `${(seconds * 1000).toFixed(2)} ms`;
  // one sample of slack for float rounding
  const pass =
    split.silences.length === 0 &&
    Math.abs(split.seconds - alone) <= 1 / split.sampleRate;
  failed ||= !pass;
  console.log(report(`${ext} single`, single));
  console.log(report(`${ext} split`, split));
  console.log(
    `${ext}: ${pass ? 'PASS' : 'FAIL'}: split minus the parts alone ${ms(split.seconds - alone)}, minus the single file ${ms(split.seconds - single.seconds)}\n`,
  );
}
console.log(`tone and recordings in ${work}`);
process.exitCode = failed ? 1 : 0;
