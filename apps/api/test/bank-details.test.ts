import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mailOutbox } from '../src/mail/mailer';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// The account and UPI ID bills ask to be paid into, set for the business with a branch's own
// override, and what a credit bill then says: its terms and how to pay.
let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
const account = { accountName: 'Ravi & Sons', bankName: 'HDFC Bank', accountNo: '50100012345678', ifsc: 'hdfc0001234', branch: 'MG Road', accountType: 'CURRENT', upiId: 'ravisons@okhdfc' };

beforeAll(async () => {
  process.env.MAIL_TRANSPORT = 'memory';
  t = await startApp();
  admin = await t.login();
  ctx = await t.branchWithRegister(admin);
});
afterAll(async () => {
  await t.ok('PATCH', '/business/settings', admin, { bankDetails: null, printBankDetails: false, printPaymentQr: false });
  delete process.env.MAIL_TRANSPORT;
  await t.close();
});

describe('bank details', () => {
  it('are checked and saved for the business', async () => {
    const bad = await t.call('PATCH', '/business/settings', admin, { bankDetails: { ...account, ifsc: 'HDFC1234' } });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/IFSC/);

    const saved = await t.ok('PATCH', '/business/settings', admin, { bankDetails: account, printBankDetails: true, printPaymentQr: true });
    expect(saved).toMatchObject({ bankDetails: { ifsc: 'HDFC0001234', accountNo: '50100012345678' }, printBankDetails: true, printPaymentQr: true });
    expect(await t.ok('GET', '/business/settings', admin)).toMatchObject({ bankDetails: { upiId: 'ravisons@okhdfc' } });
  });

  it("can be the branch's own, and cleared back to the business's", async () => {
    const own = await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { bankDetails: { upiId: 'mgroad@okicici' } });
    expect(own.bankDetails).toMatchObject({ upiId: 'mgroad@okicici', accountNo: null });
    expect((await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { bankDetails: null })).bankDetails).toBeNull();
  });

  it('print on an emailed credit bill with its terms (the QR is left out of email)', async () => {
    const customer = await t.ok('POST', '/customers', admin, { branchId: ctx.branch.id, name: 'Mehta Stores', paymentTermsDays: 30 });
    const item = await t.item(ctx.token, ctx.branch.id, { sellPrice: 1000 });
    const { invoice } = await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customer.id, [line(item.id, { rate: 1000 })], [{ mode: 'CASH', amount: 200 }]));
    mailOutbox.length = 0;
    await t.ok('POST', `/sales/${invoice.id}/email-receipt`, ctx.token, { email: 'accounts@mehta.example' });
    const text = mailOutbox.at(-1)!.text;
    expect(text).toMatch(/Credit terms: 30 days · Due: \d{2}-\d{2}-\d{4}/);
    expect(text).toContain('IFSC: HDFC0001234');
    expect(text).toContain('UPI: ravisons@okhdfc');
    expect(text).not.toContain('Scan to pay');
  });
});
