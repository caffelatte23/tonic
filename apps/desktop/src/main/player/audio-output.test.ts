import { expect, test } from 'vitest';

import { audioOutputFor } from './audio-output.ts';

test('a saved device falls back to the Windows default when it disappears', () => {
  const headphones = { name: 'wasapi/headphones', description: 'Headphones' };
  const speakers = { name: 'wasapi/speakers', description: 'Speakers' };
  const selected = audioOutputFor(headphones.name, [headphones, speakers]);
  expect(selected.selected).toBe(headphones.name);
  expect(audioOutputFor(selected.selected, [speakers])).toEqual({
    selected: 'auto',
    devices: [speakers],
  });
});
