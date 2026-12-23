import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { ADMIN, call, openShop } from './shop';

// The GSTR-9 working report on the GST screen: this year's sales in Table 4, as CSV too.
test('GSTR-9 working report shows the year and downloads as CSV', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: `G9-${randomUUID().slice(0, 6)}`, name: 'Annual Test Kettle', uom: 'PCS', sellPrice: 1180, mrp: 1180, taxRate: 18, taxMode: 'INCLUSIVE', hsnCode: '8516' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 5 });
  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  await call(request, 'POST', '/sales/checkout', register.token, {
    branchId: branch.id,
    customerId: (await call(request, 'POST', '/customers', token, { branchId: branch.id, name: `Annual Buyer ${randomUUID().slice(0, 4)}` })).id,
    lines: [{ itemId: item.id, qty: 1, rate: 1180, taxRate: 18, taxMode: 'INCLUSIVE' }],
    payments: [{ mode: 'UPI', amount: 1180, reference: 'UPI-G9' }],
    idempotencyKey: randomUUID()
  });
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 0 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/gst');
  await page.getByRole('combobox', { name: 'Return', exact: true }).selectOption('GSTR9');

  await expect(page.getByText('Table 4: outward supplies on which tax is payable')).toBeVisible();
  await expect(page.getByRole('row', { name: /4A Supplies to unregistered persons/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /8516/ })).toBeVisible();
  await expect(page.getByText(/so GSTR-9 is optional/)).toBeVisible();
  await expect(page.getByText(/isn't over yet/)).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/gstr9.png`, fullPage: true });

  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^GSTR9_working_29ABCDE1234F1ZW_\d{4}-\d{2}\.csv$/);
  const csv = await readFile((await file.path())!, 'utf8');
  expect(csv).toContain('Table 17: HSN summary of outward supplies');
  expect(csv).toContain('8516');
});
