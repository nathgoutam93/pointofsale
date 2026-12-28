import { expect, test } from '@playwright/test';
import { ADMIN, call, openShop } from './shop';

// Buying from a supplier, paying part of it and a purchase return with its debit note, through the real screens.
test('buy from a new supplier, pay part, make a purchase return', async ({ page, request }) => {
  const { token } = await openShop(request);
  await call(request, 'POST', '/items', token, { code: 'SUP-RICE', name: 'Supplier Test Rice', uom: 'PCS', sellPrice: 80, mrp: 80, taxRate: 0, taxMode: 'EXCLUSIVE' });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);

  // 10 at ₹50 from a supplier added with the purchase.
  await page.goto('/purchases');
  await page.getByRole('combobox', { name: 'Supplier', exact: true }).selectOption('new');
  await page.getByLabel("New supplier's name").fill('Ganesh Wholesale');
  const picker = page.getByPlaceholder('Add an item by name or code');
  await picker.fill('SUP-RICE');
  await picker.press('Enter');
  const row = page.getByRole('row', { name: /Supplier Test Rice/ });
  await row.getByRole('spinbutton').first().fill('10');
  await row.getByRole('spinbutton').nth(1).fill('50');
  await page.getByRole('button', { name: 'Save Purchase' }).click();
  await expect(page.getByText(/saved\. Stock added, and item costs set to the prices paid/)).toBeVisible();

  // The supplier is owed ₹500; ₹200 paid by bank leaves ₹300.
  await page.goto('/suppliers');
  await page.getByRole('button', { name: /Ganesh Wholesale/ }).click();
  await expect(page.getByText('We owe').locator('..')).toContainText('500.00');
  await page.getByLabel('Amount').fill('200');
  await page.getByLabel('Reference (cheque no., UTR...)').fill('UTR-42');
  await page.getByRole('button', { name: 'Record Payment' }).click();
  await expect(page.getByText(/Paid ₹200\.00 to Ganesh Wholesale/)).toBeVisible();
  await expect(page.getByText('We owe').locator('..')).toContainText('300.00');

  // A purchase return of 2 damaged: ₹100 off what is owed, with a debit note to print.
  await page.goto('/purchases');
  await page.getByRole('button', { name: /Ganesh Wholesale/ }).first().click();
  await page.getByLabel('Return qty of Supplier Test Rice').fill('2');
  await page.getByPlaceholder('Damaged, expired, wrong item...').fill('Damaged bags');
  await page.getByRole('button', { name: 'Save Purchase Return' }).click();
  await expect(page.getByText(/Debit note [A-Z0-9]{3}D\/\d{2}\/\d{5}: ₹100\.00 comes off what Ganesh Wholesale is owed/)).toBeVisible();
  const note = page.locator('#printable-invoice');
  await expect(note).toContainText('DEBIT NOTE');
  await expect(note).toContainText('Supplier: Ganesh Wholesale');
  await expect(note).toContainText('Reason: Damaged bags');
  await expect(note).toContainText('Rupees One Hundred Only');
  await expect(page.getByRole('button', { name: 'Print Debit Note' })).toBeVisible();
  if (process.env.E2E_SCREENSHOTS) await note.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/debit-note.png` });

  await page.goto('/suppliers');
  await page.getByRole('button', { name: /Ganesh Wholesale/ }).click();
  await expect(page.getByText('We owe').locator('..')).toContainText('200.00');
  await expect(page.getByText(/Debit note [A-Z0-9]{3}D\//).first()).toBeVisible();
});
