import { expect, test } from 'vitest';

import { phoneSummary } from '@/library/phone-summary';

test('permission denial remains visible when scanning switches the mode off', () => {
  expect(phoneSummary('off', 'denied')).toContain('許可');
  expect(phoneSummary('off', 'off')).toContain('出しません');
});
test('describes the selected source unless the scan failed', () => {
  expect(phoneSummary('all', 'ready')).toContain('まとめて');
  expect(phoneSummary('folders', 'ready')).toContain('フォルダ');
  expect(phoneSummary('folders', 'failed')).toContain('開き直して');
});
