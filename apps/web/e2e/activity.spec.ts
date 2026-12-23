import { expect, test } from '@playwright/test';
import { randomUUID } from 'crypto';
import { ADMIN, call, openShop } from './shop';

// The activity log opens on the last 90 days; older entries are kept and a period choice away.
test('activity shows the last 90 days, and any year on request', async ({ page, request }) => {
  const { token, branch } = await openShop(request);
  const name = `Activity Test Soap ${randomUUID().slice(0, 6)}`;
  await call(request, 'POST', '/items', token, { code: `ACT-${randomUUID().slice(0, 6)}`, name, uom: 'PCS', sellPrice: 40, mrp: 40, taxRate: 0, taxMode: 'EXCLUSIVE', branchId: branch.id });

  await page.goto('/');
  await page.fill('#login-username', ADMIN.username);
  await page.fill('#login-password', ADMIN.password);
  await page.click('button[type=submit]');
  await page.waitForURL(/\/(pos|open-register)/);
  await page.goto('/activity');

  const when = page.getByRole('combobox', { name: 'When' });
  await expect(when).toHaveValue('preset-0');
  await expect(page.getByText('Showing the last 90 days.')).toBeVisible();
  await expect(page.getByText(name).first()).toBeVisible();

  // Last financial year has none of today's entries; all dates has them again.
  const now = new Date();
  const fyStart = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
  await when.selectOption({ label: `FY ${fyStart - 1}-${String(fyStart % 100).padStart(2, '0')}` });
  await expect(page.getByText(name)).toHaveCount(0);
  await when.selectOption({ label: 'All dates' });
  await expect(page.getByText('Showing every entry.')).toBeVisible();
  await expect(page.getByText(name).first()).toBeVisible();
});
