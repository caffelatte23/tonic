import { expect, test } from 'vitest';

import {
  readThemePreference,
  saveThemePreference,
  themeKey,
  type KeyValueStore,
} from '@/theme/preference';

function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItemSync: (key) => map.get(key) ?? null,
    setItemSync: (key, value) => void map.set(key, value),
  };
}

test.each([undefined, '', 'light', '"dark"'])(
  'reads system when the stored value is %j',
  (stored) => {
    const store = memoryStore();
    if (stored !== undefined) store.setItemSync(themeKey, stored);
    expect(readThemePreference(store)).toBe('system');
  },
);

test('a saved theme reads back', () => {
  const store = memoryStore();
  saveThemePreference(store, 'mono');
  saveThemePreference(store, 'dark');
  expect(readThemePreference(store)).toBe('dark');
});

test.each(['system', 'dark', 'mono'])(
  'keeps the existing %s setting',
  (value) => {
    const store = memoryStore();
    store.setItemSync('theme', value);
    expect(readThemePreference(store)).toBe(value);
  },
);

test('a store that throws reads as system', () => {
  const store: KeyValueStore = {
    getItemSync: () => {
      throw new Error('database is locked');
    },
    setItemSync: () => {},
  };
  expect(readThemePreference(store)).toBe('system');
});
