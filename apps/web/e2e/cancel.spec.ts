import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { ADMIN, call, openShop } from './shop';

// An admin cancels a paid bill from Sales, saying where the money goes; a bill that already has a
// credit note can't be cancelled and offers a credit note instead.
test('cancel a paid bill with a refund; a credited bill offers a credit note', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: `CAN-${randomUUID().slice(0, 6)}`, name: 'Cancel Test Oil 1 L', uom: 'PCS', sellPrice: 250, mrp: 250, taxRate: 0, taxMode: 'EXCLUSIVE' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 10 });
  const customer = await call(request, 'POST', '/customers', token, { branchId: branch.id, name: `Cancel Buyer ${randomUUID().slice(0, 4)}` });
  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  const sell = (qty: number) =>
    call(request, 'POST', '/sales/checkout', register.token, {
      branchId: branch.id,
      customerId: customer.id,
      lines: [{ itemId: item.id, qty, rate: 250, taxRate: 0, taxMode: 'EXCLUSIVE' }],
      payments: [{ mode: 'UPI', amount: qty * 250, reference: 'UPI-IN' }],
      idempotencyKey: randomUUID()
    });
  const paid = (await sell(2)).invoice;
  const credited = (await sell(1)).invoice;
  const detail = await call(request, 'GET', `/sales/${credited.id}`, register.token);
  await call(request, 'POST', `/sales/${credited.id}/return`, register.token, { lines: [{ saleLineId: detail.lines[0].id, qty: 1 }], refundMode: 'UPI', refundReference: 'UPI-OUT', reason: 'Leaking' });
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 0 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/sales');

  await page.getByRole('button', { name: new RegExp(`^${paid.invoiceNo.replace(/\//g, '\\/')}`) }).first().click();
  await page.getByRole('button', { name: 'Cancel Invoice' }).click();
  const dialog = page.getByRole('dialog', { name: `Cancel ${paid.invoiceNo}` });
  await expect(dialog).toContainText('₹500.00 paid in cash, card or UPI goes back by');
  await dialog.getByRole('button', { name: 'Cancel Invoice' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Say why the bill is cancelled.');
  await dialog.getByLabel('Why is it cancelled?').fill('Billed to the wrong customer');
  await dialog.getByLabel(/goes back by/).selectOption('UPI');
  await dialog.getByLabel('Reference (UTR, optional)').fill('UTR-777');
  await dialog.getByRole('button', { name: 'Cancel Invoice' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status')).toContainText(`Cancelled ${paid.invoiceNo}; its stock is back on hand, ₹500.00 refunded by UPI.`);
  await expect(page.getByText('₹500.00 refunded by UPI (UTR-777)')).toBeVisible();

  // Already credited: no Cancel, a credit note instead, on that bill.
  await page.getByRole('button', { name: new RegExp(`^${credited.invoiceNo.replace(/\//g, '\\/')}`) }).first().click();
  const instead = page.getByRole('link', { name: 'Make Credit Note' });
  await expect(instead).toBeVisible();
  await expect(instead).toHaveAttribute('title', /already has credit notes/);
  await expect(instead).toHaveAttribute('href', new RegExp(`/returns\\?invoice=${encodeURIComponent(credited.invoiceNo).replace(/%2F/g, '(%2F|/)')}`));
  await expect(page.getByRole('button', { name: 'Cancel Invoice' })).toHaveCount(0);
});
