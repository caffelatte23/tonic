import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import writeFileAtomic from 'write-file-atomic';

/** Writes a temp file, fsyncs it and renames it over `file`, so a crash or a power cut never leaves a half or empty file. */
export function saveJson(file: string, value: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileAtomic.sync(file, JSON.stringify(value));
}
