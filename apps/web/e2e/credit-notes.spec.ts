import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { ADMIN, call, openShop } from './shop';

// Goods come back from a paid bill of a customer who owes on another: the credit note pays that
// bill off first, then the next one is kept for replacement goods. The printed note is a credit note.
test('make credit notes that settle other bills, then keep value for replacement', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: 'CN-FAN', name: 'Table Fan', uom: 'PCS', sellPrice: 1000, mrp: 1000, taxRate: 0, taxMode: 'EXCLUSIVE', hsnCode: '8414' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 10 });
  const customer = await call(request, 'POST', '/customers', token, { branchId: branch.id, name: 'Mehta Stores' });
  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  const sell = async (qty: number, paid: number) =>
    (
      await call(request, 'POST', '/sales/checkout', register.token, {
        branchId: branch.id,
        customerId: customer.id,
        lines: [{ itemId: item.id, qty, rate: 1000, taxRate: 0, taxMode: 'EXCLUSIVE' }],
        payments: paid > 0 ? [{ mode: 'CASH', amount: paid }] : [],
        idempotencyKey: randomUUID()
      })
    ).invoice;
  const unpaid = await sell(1, 0);
  const paid = await sell(2, 2000);
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 2000 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.getByRole('button', { name: /^Open / }).first().click();
  await page.waitForURL(/\/pos/);
  await page.getByRole('link', { name: 'Credit Notes' }).click();
  await expect(page.getByRole('heading', { name: 'Credit Notes', level: 2 })).toBeVisible();

  const makeNote = async () => {
    await page.getByRole('button', { name: 'New Credit Note' }).click();
    await page.getByPlaceholder('Type invoice no or customer name').fill(paid.invoiceNo);
    await page.getByRole('button', { name: new RegExp(`^${paid.invoiceNo.replace(/\//g, '\\/')} `) }).click();
    await page.getByRole('spinbutton').fill('1');
    await page.getByPlaceholder(/Why the goods came back/).fill('Motor hums');
  };

  // The first: it all comes off the unpaid bill.
  await makeNote();
  await expect(page.getByText('Owed on other bills:').locator('..')).toContainText('₹1,000.00');
  await expect(page.getByText('Nothing is left')).toBeVisible();
  await page.getByRole('button', { name: 'Make credit note' }).click();
  await expect(page.getByText(/^Credit note .* made$/)).toBeVisible();
  await expect(page.getByText(`₹1,000.00 off ${unpaid.invoiceNo}`)).toBeVisible();
  const note = page.locator('.receipt-text');
  await expect(note).toContainText('CREDIT NOTE');
  await expect(note).toContainText(`Against invoice`);
  await expect(note).not.toContainText(/Refund/);

  // The second: nothing owed now; a named customer gets an advance by default, here replacement goods.
  await makeNote();
  const settle = page.getByLabel('What is left');
  await expect(settle).toHaveValue('WALLET');
  await settle.selectOption('REPLACEMENT');
  await expect(page.getByText('For replacement goods')).toBeVisible();
  await page.getByRole('button', { name: 'Make credit note' }).click();
  await expect(page.getByText(/^Credit note .* made$/)).toBeVisible();
  await expect(page.getByText('₹1,000.00 for replacement goods')).toBeVisible();
  await expect(page.getByText(/₹0\.00 used/)).toBeVisible();

  // No cash went out: the drawer is as it was opened.
  await page.getByRole('button', { name: 'Close Register' }).first().click();
  await page.getByPlaceholder('0.00').fill('0');
  const dialog = page.getByRole('dialog', { name: 'Close Register' });
  await dialog.getByRole('button', { name: 'Close Register' }).click();
  await expect(dialog.getByText('Difference').locator('..')).toContainText('Balanced');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/\/open-register$/);
});
