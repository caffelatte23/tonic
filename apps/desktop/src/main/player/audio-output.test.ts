import { expect, test } from 'vitest';

import { audioOutputFor } from './audio-output.ts';

const headphones = { name: 'wasapi/headphones', description: 'Headphones' };
const speakers = { name: 'wasapi/speakers', description: 'Speakers' };

test('a missing device plays on the Windows default and keeps the saved choice', () => {
  expect(audioOutputFor(headphones.name, [speakers])).toEqual({
    selected: headphones.name,
    active: 'auto',
    devices: [speakers],
  });
});

test('the returning device becomes active again', () => {
  const disconnected = audioOutputFor(headphones.name, [speakers]);
  const reconnected = audioOutputFor(disconnected.selected, [
    headphones,
    speakers,
  ]);
  expect(reconnected.active).toBe(headphones.name);
});
