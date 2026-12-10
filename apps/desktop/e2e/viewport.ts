import { expect } from 'vitest';

import type { Page } from 'playwright-core';

export async function expectViewportSize(
  page: Page,
  width: number,
  height: number,
) {
  // Electron's conversion at fractional display scales can round either dimension by one pixel.
  await expect
    .poll(
      async () => {
        const [actualWidth, actualHeight] = await page.evaluate(
          () => [innerWidth, innerHeight] as const,
        );
        return Math.max(
          Math.abs(actualWidth - width),
          Math.abs(actualHeight - height),
        );
      },
      { message: `Expected a viewport within 1 px of ${width} × ${height}` },
    )
    .toBeLessThanOrEqual(1);
}
