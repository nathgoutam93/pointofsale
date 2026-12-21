import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { ADMIN, call, openShop } from './shop';

// A customer's khata: two bills on credit, then one payment against them from the Customers screen.
test('receive a payment against a customer’s credit bills', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: 'KHATA-OIL', name: 'Mustard Oil 1 L', uom: 'PCS', sellPrice: 1000, mrp: 1000, taxRate: 0, taxMode: 'EXCLUSIVE', hsnCode: '1514' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 10 });
  const customer = await call(request, 'POST', '/customers', token, { branchId: branch.id, name: 'Sharma Kirana', paymentTermsDays: 30 });
  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  for (let i = 0; i < 2; i += 1) {
    await call(request, 'POST', '/sales/checkout', register.token, {
      branchId: branch.id,
      customerId: customer.id,
      lines: [{ itemId: item.id, qty: 1, rate: 1000, taxRate: 0, taxMode: 'EXCLUSIVE' }],
      payments: [],
      idempotencyKey: randomUUID()
    });
  }
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 0 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/customers');
  await page.getByRole('button', { name: /Sharma Kirana/ }).first().click();

  // ₹500 from their old paper khata.
  await page.getByRole('button', { name: 'Set', exact: true }).click();
  await page.getByLabel('Amount owed').fill('500');
  await page.getByLabel('Note').last().fill('Old khata');
  await page.getByRole('button', { name: 'Save opening balance' }).click();
  await expect(page.getByText(/as of \d{4}-\d{2}-\d{2}/)).toBeVisible();

  const panel = page.locator('[data-tour="customers-receive"]');
  await expect(panel).toContainText('Owed now ₹2,500.00');
  // No register open: cash can't be taken, a bank transfer can.
  await panel.getByLabel('Paid by').selectOption('BANK_TRANSFER');
  await panel.getByLabel('Amount').fill('1500');
  await panel.getByLabel('UTR number').fill('UTR-777');
  await panel.getByLabel('Note').fill('Collected by Ravi');
  await expect(panel).toContainText('owed after ₹1,000.00');
  await panel.getByRole('button', { name: 'Record receipt' }).click();

  // The opening balance is paid first, then the oldest bill.
  await expect(panel.getByRole('status')).toContainText('paying Opening balance, ');
  await expect(panel.getByRole('status')).toContainText('Owed now ₹1,000.00');
  await expect(panel).toContainText('Bank transfer UTR-777');
  await expect(page.getByText('Amount due').locator('..')).toContainText('1,000.00');
  if (process.env.E2E_SCREENSHOTS) await panel.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/receive-payment.png` });
});
