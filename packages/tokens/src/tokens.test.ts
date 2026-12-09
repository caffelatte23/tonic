import assert from 'node:assert/strict';

import { test } from 'vitest';

import { resolveTheme, nativeTheme } from './native.ts';
import { themes, type ThemeName } from './tokens.ts';

const luminance = (hex: string) => {
  const channel = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};
const contrast = (a: string, b: string) => {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

test('every theme defines the same roles', () => {
  assert.deepEqual(
    Object.keys(themes.mono).sort(),
    Object.keys(themes.dark).sort(),
  );
});

for (const name of Object.keys(themes) as ThemeName[]) {
  const t = themes[name];
  test(`${name}: text meets 4.5:1 on every surface it sits on`, () => {
    for (const ground of [t.bg, t.surface, t.selected, t.field, t.bar]) {
      assert.ok(contrast(t.text, ground) >= 4.5, `text on ${ground}`);
      assert.ok(contrast(t.textSub, ground) >= 4.5, `textSub on ${ground}`);
    }
  });
  test(`${name}: controls, focus and accent are distinguishable`, () => {
    assert.ok(contrast(t.control, t.bg) >= 3, 'control border on bg');
    assert.ok(contrast(t.focus, t.bg) >= 3, 'focus ring on bg');
    assert.ok(contrast(t.onAccent, t.accent) >= 4.5, 'onAccent on accent');
    assert.ok(contrast(t.danger, t.bg) >= 4.5, 'danger text on bg');
    assert.ok(contrast(t.onDanger, t.danger) >= 4.5, 'onDanger on danger');
    assert.ok(contrast(t.bg, t.text) >= 4.5, 'toast text on toast');
    assert.ok(contrast(t.toastAction, t.text) >= 4.5, 'toast action on toast');
  });
}

test('theme preference resolves against the system setting', () => {
  assert.equal(resolveTheme('system', 'light'), 'mono');
  assert.equal(resolveTheme('system', 'dark'), 'dark');
  assert.equal(resolveTheme('system', null), 'dark');
  assert.equal(resolveTheme('mono', 'dark'), 'mono');
});

test('native text styles carry pixel line heights and a weight-specific family', () => {
  const t = nativeTheme('dark').text;
  assert.deepEqual(t.title, {
    fontFamily: 'IBMPlexSansJP_600SemiBold',
    fontSize: 24,
    lineHeight: 31,
  });
  assert.equal(t.data.fontFamily, 'IBMPlexMono_400Regular');
});
