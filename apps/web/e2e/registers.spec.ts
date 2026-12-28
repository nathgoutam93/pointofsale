import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { readFile } from 'fs/promises';
import { ADMIN, call, openShop } from './shop';

// An accountant's year: a bill found by its number from Sales, the bills narrowed to a financial
// year, and the four registers on Reports, printed or saved as CSV.
test('find a bill by number and year; the registers list it and export', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: `REG-${randomUUID().slice(0, 6)}`, name: 'Register Test Rice 5 kg', uom: 'PCS', sellPrice: 590, mrp: 590, taxRate: 18, taxMode: 'INCLUSIVE' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 10 });
  const customer = await call(request, 'POST', '/customers', token, { branchId: branch.id, name: `Register Buyer ${randomUUID().slice(0, 4)}` });
  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  const { invoice } = await call(request, 'POST', '/sales/checkout', register.token, {
    branchId: branch.id,
    customerId: customer.id,
    lines: [{ itemId: item.id, qty: 1, rate: 590, taxRate: 18, taxMode: 'INCLUSIVE' }],
    payments: [{ mode: 'UPI', amount: 590, reference: 'UPI-REG' }],
    idempotencyKey: randomUUID()
  });
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 0 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);

  // Sales: the bill by its number, then by year (this one has it, last year's doesn't).
  await page.goto('/sales');
  await page.getByPlaceholder('Search by invoice, customer, status, or staff').fill(invoice.invoiceNo);
  const row = page.getByRole('button', { name: new RegExp(`^${invoice.invoiceNo.replace(/\//g, '\\/')}`) });
  await expect(row).toHaveCount(1);
  const now = new Date();
  const fyStart = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  const fyLabel = (start: number) => `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  const period = page.getByLabel('Bills from');
  await period.selectOption({ label: fyLabel(fyStart) });
  await expect(row).toHaveCount(1);
  await period.selectOption({ label: fyLabel(fyStart - 1) });
  await expect(row).toHaveCount(0);
  await period.selectOption({ label: 'All dates' });
  await row.click();
  await expect(page.getByText('Register Test Rice 5 kg').first()).toBeVisible();

  // Reports → Registers: this year's sales register holds the bill with its tax split.
  await page.goto('/reports');
  const registers = page.locator('[data-tour="reports-registers"]');
  await registers.scrollIntoViewIfNeeded();
  await expect(registers.getByLabel('Register period')).toHaveValue(`${fyStart}-04-01`);
  const line = registers.locator('tr', { hasText: invoice.invoiceNo });
  await expect(line).toContainText('500.00');
  await expect(line).toContainText('45.00');
  await expect(line).toContainText('Paid');
  if (process.env.E2E_SCREENSHOTS) await registers.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/registers.png` });

  const downloading = page.waitForEvent('download');
  await registers.getByRole('button', { name: 'Download CSV' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^sales-register-.*\.csv$/);
  const csv = await readFile((await file.path())!, 'utf8');
  expect(csv).toContain(invoice.invoiceNo);
  expect(csv.trim().split('\r\n').at(-1)).toMatch(/^Total,/);

  // The other registers open too.
  for (const name of ['Purchase Register', 'Credit Note Register', 'Debit Note Register']) {
    await registers.getByLabel('Register', { exact: true }).selectOption({ label: name });
    await expect(registers.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
  }
});
