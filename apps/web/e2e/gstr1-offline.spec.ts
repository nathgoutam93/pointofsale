import { expect, test } from '@playwright/test';
import { ADMIN, openShop } from './shop';

// GSTR-1 for the GST Offline Tool: one CSV per section, in a zip, from the GST screen.
test('GSTR-1 downloads as Offline Tool CSVs', async ({ page, request }) => {
  await openShop(request);
  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/gst');
  const button = page.getByRole('button', { name: 'Offline Tool CSVs (zip)' });
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  const downloading = page.waitForEvent('download');
  await button.click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^GSTR1_offline_29ABCDE1234F1ZW_\d{4}-\d{2}(_\d{4}-\d{2})?\.zip$/);
});
