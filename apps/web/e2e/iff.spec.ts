import { expect, test } from '@playwright/test';
import { ADMIN, call, openShop } from './shop';

// A quarterly (QRMP) filer is offered IFF on the GST screen for a quarter's first two months;
// the third month's B2B invoices go in the quarter's GSTR-1.
test('quarterly filers get IFF for the first two months of a quarter', async ({ page, request }) => {
  const { token } = await openShop(request);
  await call(request, 'PATCH', '/business/settings', token, { gstFilingFrequency: 'QUARTERLY' });
  try {
    await page.goto('/');
    await page.fill('#login-username', ADMIN.username);
    await page.fill('#login-password', ADMIN.password);
    await page.click('button[type=submit]');
    await page.waitForURL(/\/(pos|open-register)/);
    await page.goto('/gst');

    const returnPicker = page.getByRole('combobox', { name: 'Return', exact: true });
    await expect(returnPicker).toContainText('IFF (quarterly B2B)');
    // Quarterly filers start on the quarter.
    await expect(page.getByRole('combobox', { name: 'Filing' })).toHaveValue('quarter');
    await returnPicker.selectOption('IFF');
    const month = page.getByLabel('Month', { exact: true });
    await month.fill('2026-11');
    await expect(page.getByRole('button', { name: 'Download IFF JSON' })).toBeVisible();
    await expect(page.getByText('No invoices to registered buyers this month')).toBeVisible();
    await expect(page.getByTestId('gstr1-filing')).toContainText('2026-11');
    if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/iff.png`, fullPage: true });

    await month.fill('2026-12');
    await expect(page.getByRole('alert')).toContainText("quarter's first two months");
  } finally {
    await call(request, 'PATCH', '/business/settings', token, { gstFilingFrequency: 'MONTHLY' });
  }
});
