import type { Page } from 'playwright-core';

export async function importWelcomeFolder(page: Page) {
  await page.getByRole('button', { name: 'フォルダを追加' }).click();
  await page.getByRole('button', { name: '取り込みを始める' }).click();
}
