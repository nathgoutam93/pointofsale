import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { ADMIN, API, call, openShop } from './shop';

// Bank details and the UPI QR are set in Settings, and a credit bill then prints its terms, due date,
// the account to pay into and a QR for what it still owes, on the receipt and on A4.
test('a credit bill prints its terms, bank details and a payment QR', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const item = await call(request, 'POST', '/items', token, { code: 'PAY-RICE', name: 'Sona Masoori 25 kg', uom: 'PCS', sellPrice: 1500, mrp: 1500, taxRate: 5, taxMode: 'INCLUSIVE', hsnCode: '1006' });
  await call(request, 'POST', '/stock/opening', token, { branchId: branch.id, itemId: item.id, qty: 10 });
  const customer = await call(request, 'POST', '/customers', token, { branchId: branch.id, name: 'Mehta Stores', paymentTermsDays: 30 });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/settings');
  const bank = page.getByTestId('bank-details');
  await bank.getByLabel('Account holder').fill('Smoke Test Stores');
  await bank.getByLabel('Bank', { exact: true }).fill('HDFC Bank');
  await bank.getByLabel('Account number').fill('50100012345678');
  await bank.getByLabel('IFSC').fill('hdfc123');
  await expect(bank).toContainText('4 letters, a 0, then 6 letters or digits');
  await bank.getByLabel('IFSC').fill('hdfc0001234');
  await bank.getByLabel('Account type').selectOption('CURRENT');
  await bank.getByLabel('UPI ID').fill('smoketest@okhdfc');
  await bank.getByLabel('Print bank details on bills').check();
  await bank.getByLabel('Print a payment QR (UPI) for what a bill still owes').check();
  await page.getByRole('button', { name: 'Save Business Settings' }).click();
  await expect.poll(async () => (await call(request, 'GET', '/business/settings', token)).bankDetails?.ifsc).toBe('HDFC0001234');

  const register = await call(request, 'POST', '/registers/open', token, { branchId: branch.id, openingBalance: 0 });
  const sale = await call(request, 'POST', '/sales/checkout', register.token, {
    branchId: branch.id,
    customerId: customer.id,
    lines: [{ itemId: item.id, qty: 1, rate: 1500, taxRate: 5, taxMode: 'INCLUSIVE' }],
    payments: [{ mode: 'CASH', amount: 500 }],
    idempotencyKey: randomUUID()
  });
  await call(request, 'POST', '/registers/close', register.token, { closingBalance: 500 });

  try {
    await page.goto('/sales');
    await page.getByRole('button', { name: new RegExp(sale.invoice.invoiceNo) }).first().click();
    const slip = page.locator('.receipt-text').first();
    await expect(slip).toContainText(/Credit terms: 30 days · Due: \d{2}-\d{2}-\d{4}/);
    await expect(slip).toContainText('IFSC: HDFC0001234');
    await expect(slip).toContainText('Scan to pay');
    await expect(page.locator('svg.receipt-qr').first()).toBeVisible();

    await page.getByRole('button', { name: 'A4', exact: true }).click();
    const invoice = page.locator('#printable-invoice');
    await expect(invoice).toContainText(/Credit terms: 30 days · Due: \d{2}-\d{2}-\d{4}/);
    await expect(invoice).toContainText('A/c no.: 50100012345678 (Current)');
    await expect(invoice).toContainText('UPI: smoketest@okhdfc');
    await expect(invoice.locator('svg.a4-qr-code')).toBeVisible();
    if (process.env.E2E_SCREENSHOTS) await invoice.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/a4-credit-invoice.png` });
  } finally {
    await request.patch(`${API}/business/settings`, { headers: { Authorization: `Bearer ${token}` }, data: { bankDetails: null, printBankDetails: false, printPaymentQr: false } });
  }
});
