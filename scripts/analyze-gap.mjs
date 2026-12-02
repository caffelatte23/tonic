// Gapless check on a recorded test tone (a continuous sine), rebuilt from the PoC 1 / PoC 3 method.
//   node scripts/analyze-gap.mjs <recording.wav> [frequency=330]   silences, clicks and total length
//   node scripts/analyze-gap.mjs gen <dir>                          writes the test tone, see makeTone
//   node scripts/analyze-gap.mjs selftest
// A silence is the signal staying near zero longer than a sine ever does. A click is a sample the sine
// recurrence x[n] = 2cos(w) x[n-1] - x[n-2] does not predict, as a ratio of the amplitude (0.05 or more).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import ffmpeg from 'ffmpeg-static';

const clickThreshold = 0.05;

/** Channel 0 of a PCM or float WAV, as numbers in [-1, 1]. */
export function readWav(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  assert.equal(tag(0), 'RIFF', 'not a WAV file');
  let format;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      const code = view.getUint16(body, true);
      format = {
        // WAVE_FORMAT_EXTENSIBLE keeps the real code at the start of its sub-format GUID
        float: (code === 0xfffe ? view.getUint16(body + 24, true) : code) === 3,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      assert(format, 'data chunk before fmt chunk');
      const { float, channels, sampleRate, bits } = format;
      const step = (bits / 8) * channels;
      // a writer killed before it finalized the header leaves the size wrong: trust the file length
      const count = Math.floor(Math.min(size, bytes.length - body) / step);
      const samples = new Float64Array(count);
      for (let i = 0; i < count; i++) {
        const p = body + i * step;
        samples[i] = float
          ? bits === 64
            ? view.getFloat64(p, true)
            : view.getFloat32(p, true)
          : bits === 16
            ? view.getInt16(p, true) / 0x8000
            : bits === 32
              ? view.getInt32(p, true) / 0x80000000
              : bits === 24
                ? ((view.getInt8(p + 2) << 16) | view.getUint16(p, true)) /
                  0x800000
                : (bytes[p] - 128) / 128;
      }
      return { sampleRate, samples };
    }
    at = body + size + (size % 2);
  }
  throw new Error('no data chunk');
}

/** Silences and clicks in a recording of a `frequency` Hz sine. Times in seconds. */
export function analyze({ sampleRate, samples }, frequency = 330) {
  const period = sampleRate / frequency;
  const peaks = [];
  for (
    let start = 0;
    start + period <= samples.length;
    start += Math.ceil(period)
  ) {
    let peak = 0;
    for (let i = start; i < start + period; i++)
      peak = Math.max(peak, Math.abs(samples[i]));
    peaks.push(peak);
  }
  peaks.sort((a, b) => a - b);
  const amplitude = peaks[Math.floor(peaks.length / 2)] ?? 0;

  // a sine stays under 5% of its amplitude for about 2% of a period; 0.2 ms covers several of those
  const quiet = amplitude * 0.05;
  const minRun = Math.max(8, Math.round(sampleRate * 0.0002));
  const runs = [];
  for (let i = 0; i < samples.length;) {
    if (Math.abs(samples[i]) >= quiet) {
      i++;
      continue;
    }
    const start = i;
    while (i < samples.length && Math.abs(samples[i]) < quiet) i++;
    if (i - start >= minRun) runs.push({ start, end: i });
  }
  const leading = runs[0]?.start === 0 ? runs.shift() : undefined;
  const trailing = runs.at(-1)?.end === samples.length ? runs.pop() : undefined;
  const silences = runs.map(({ start, end }) => ({
    at: start / sampleRate,
    ms: ((end - start) / sampleRate) * 1000,
  }));

  const k = 2 * Math.cos((2 * Math.PI) / period);
  const first = leading?.end ?? 0;
  const last = trailing?.start ?? samples.length;
  const clicks = [];
  for (let n = first + 2; n < last; n++) {
    const strength =
      Math.abs(samples[n] - k * samples[n - 1] + samples[n - 2]) / amplitude;
    if (strength < clickThreshold) continue;
    const near = clicks.at(-1);
    // one discontinuity disturbs a few samples: count it once, at its strongest
    if (near && n / sampleRate - near.at < 0.01) {
      if (strength > near.strength)
        Object.assign(near, { at: n / sampleRate, strength });
    } else clicks.push({ at: n / sampleRate, strength });
  }

  return {
    seconds: samples.length / sampleRate,
    sampleRate,
    amplitude,
    leadingMs: leading ? (leading.end / sampleRate) * 1000 : 0,
    trailingMs: trailing
      ? ((trailing.end - trailing.start) / sampleRate) * 1000
      : 0,
    silences,
    clicks,
  };
}

export const formats = {
  flac: ['-c:a', 'flac', '-sample_fmt', 's16'],
  mp3: ['-c:a', 'libmp3lame', '-b:a', '256k'],
  m4a: ['-c:a', 'aac', '-b:a', '256k'],
  opus: ['-c:a', 'libopus', '-b:a', '160k'],
};

/**
 * The PoC test tone: a 330 Hz sine, 9.1 s at 48 kHz (Opus's own rate, so nothing is resampled), cut where
 * the sine is not at zero (3.00075 s near a peak, 6.000375 s at 45 degrees). For each format writes
 * `<dir>/<format>/full.<ext>` and `part1..3.<ext>`, each part encoded on its own like an album's songs.
 */
export async function makeTone(dir) {
  const run = promisify(execFile);
  const cuts = [0, 144_036, 288_018, 9.1 * 48_000];
  await Promise.all(
    Object.entries(formats).map(async ([ext, codec]) => {
      mkdirSync(join(dir, ext), { recursive: true });
      const encode = (filter, name) =>
        run(ffmpeg, [
          ...[
            '-y',
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=330:sample_rate=48000:duration=9.1',
          ],
          ...(filter ? ['-af', filter] : []),
          ...codec,
          join(dir, ext, `${name}.${ext}`),
        ]);
      await encode('', 'full');
      for (let i = 1; i <= 3; i++) {
        await encode(
          `atrim=start_sample=${cuts[i - 1]}:end_sample=${cuts[i]},asetpts=PTS-STARTPTS`,
          `part${i}`,
        );
      }
    }),
  );
}

export function report(name, result) {
  const lines = [
    `${name}: ${result.seconds.toFixed(4)} s at ${result.sampleRate} Hz, amplitude ${result.amplitude.toFixed(3)}`,
    `  silence: ${result.silences.length ? result.silences.map((s) => `${s.at.toFixed(3)} s for ${s.ms.toFixed(2)} ms`).join(', ') : 'none'}` +
      ` (edges: ${result.leadingMs.toFixed(2)} ms lead, ${result.trailingMs.toFixed(2)} ms tail)`,
    `  clicks >= ${clickThreshold}: ${result.clicks.length ? result.clicks.map((c) => `${c.at.toFixed(3)} s ${c.strength.toFixed(2)}`).join(', ') : 'none'}`,
  ];
  return lines.join('\n');
}

function selftest() {
  const sampleRate = 48_000;
  const sine = (n, phase = 0) =>
    Float64Array.from(
      { length: n },
      (_, i) => 0.125 * Math.sin((2 * Math.PI * 330 * i) / sampleRate + phase),
    );
  const clean = analyze({ sampleRate, samples: sine(sampleRate * 2) });
  assert.deepEqual([clean.silences, clean.clicks], [[], []]);
  assert(Math.abs(clean.amplitude - 0.125) < 0.001);

  // 5 ms of silence at 1 s, then the sine carries on in phase
  const gapped = sine(sampleRate * 2);
  gapped.fill(0, sampleRate, sampleRate + 240);
  const gap = analyze({ sampleRate, samples: gapped });
  assert.equal(gap.silences.length, 1);
  assert(
    Math.abs(gap.silences[0].at - 1) < 0.001 &&
      Math.abs(gap.silences[0].ms - 5) < 0.2,
  );

  // a phase jump at 0.5 s is a click, and only one
  const jumped = sine(sampleRate);
  jumped.set(
    sine(sampleRate / 2, 1).subarray(0, sampleRate / 2),
    sampleRate / 2,
  );
  const click = analyze({ sampleRate, samples: jumped });
  assert.equal(click.silences.length, 0);
  assert.equal(click.clicks.length, 1);
  assert(
    Math.abs(click.clicks[0].at - 0.5) < 0.001 &&
      click.clicks[0].strength > 0.5,
  );
  console.log('selftest passed');
}

if (import.meta.main) {
  const [command, arg] = process.argv.slice(2);
  if (command === 'selftest') selftest();
  else if (command === 'gen' && arg) await makeTone(arg);
  else if (command && command !== 'gen') {
    console.log(
      report(
        command,
        analyze(readWav(readFileSync(command)), Number(arg ?? 330)),
      ),
    );
  } else {
    console.error(
      'usage: analyze-gap.mjs <recording.wav> [frequency] | gen <dir> | selftest',
    );
    process.exit(1);
  }
}
