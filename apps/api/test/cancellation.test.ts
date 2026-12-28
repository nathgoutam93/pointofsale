import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gstinCheckCharacter } from '@pos/contracts';
import { cancellationRule, gstr1DueDate, reportingReturn, type CancellationFacts } from '../src/sales/cancellation';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Cancelling bills: admins until the month's GSTR-1 is marked filed (then a credit note), with
// what was paid going back; cashiers only unpaid bills on the day.
const facts = (overrides: Partial<CancellationFacts> = {}): CancellationFacts => ({
  invoiceNo: 'MAI/1/26/00042',
  isAdmin: true,
  cancelled: false,
  paidTotal: 0,
  madeOn: '2026-10-01',
  today: '2026-11-11',
  hasCreditNotes: false,
  creditedTotal: 0,
  paidByCreditNote: null,
  receiptNos: [],
  cancelWithinDays: null,
  sellerGstin: '29ABCDE1234F1ZW',
  filed: false,
  filingFrequency: 'MONTHLY',
  b2b: false,
  ...overrides
});

describe('the cancel rule', () => {
  it("lets an admin cancel a 1 October bill on 11 November while October's GSTR-1 isn't filed", () => {
    expect(gstr1DueDate('2026-10')).toBe('2026-11-11');
    expect(cancellationRule(facts())).toMatchObject({ allowed: true, confirmNotFiled: false, period: '2026-10' });
    // After the due date the admin confirms it isn't filed yet.
    expect(cancellationRule(facts({ today: '2026-11-12' }))).toMatchObject({ allowed: true, confirmNotFiled: true });
    // Without a GSTIN there is no GSTR-1 to worry about.
    expect(cancellationRule(facts({ today: '2027-02-01', sellerGstin: null }))).toMatchObject({ allowed: true, confirmNotFiled: false });
  });

  it('follows quarterly filers: B2B bills of the first two months in IFF, the rest in the quarter', () => {
    expect(reportingReturn('2026-10', 'MONTHLY', true)).toEqual({ returnName: 'GSTR-1', dueDate: '2026-11-11' });
    expect(reportingReturn('2026-10', 'QUARTERLY', true)).toEqual({ returnName: 'IFF', dueDate: '2026-11-13' });
    expect(reportingReturn('2026-11', 'QUARTERLY', true)).toEqual({ returnName: 'IFF', dueDate: '2026-12-13' });
    expect(reportingReturn('2026-12', 'QUARTERLY', true)).toEqual({ returnName: 'GSTR-1', dueDate: '2027-01-13' });
    expect(reportingReturn('2026-10', 'QUARTERLY', false)).toEqual({ returnName: 'GSTR-1', dueDate: '2027-01-13' });
    expect(reportingReturn('2027-01', 'QUARTERLY', false)).toEqual({ returnName: 'GSTR-1', dueDate: '2027-04-13' });
    // A B2C bill of 1 October: no question to ask until the quarter's GSTR-1 is due on 13 January.
    expect(cancellationRule(facts({ filingFrequency: 'QUARTERLY', today: '2027-01-13' }))).toMatchObject({ allowed: true, confirmNotFiled: false, returnName: 'GSTR-1' });
    expect(cancellationRule(facts({ filingFrequency: 'QUARTERLY', today: '2027-01-14' }))).toMatchObject({ confirmNotFiled: true });
    // A B2B bill: its IFF, due 13 November.
    expect(cancellationRule(facts({ filingFrequency: 'QUARTERLY', b2b: true, today: '2026-11-14' }))).toMatchObject({ confirmNotFiled: true, returnName: 'IFF', dueDate: '2026-11-13' });
    expect(cancellationRule(facts({ filingFrequency: 'QUARTERLY', b2b: true, filed: true })).reason).toMatch(/October 2026's IFF for .* is marked filed/);
  });

  it('refuses once the month is marked filed, offering a credit note', () => {
    const rule = cancellationRule(facts({ filed: true }));
    expect(rule).toMatchObject({ allowed: false, creditNoteInstead: true });
    expect(rule.reason).toMatch(/October 2026's GSTR-1 for 29ABCDE1234F1ZW is marked filed/);
  });

  it('refuses bills with credit notes or paid by one, and sends receipts to be cancelled first', () => {
    expect(cancellationRule(facts({ hasCreditNotes: true }))).toMatchObject({ allowed: false, creditNoteInstead: true });
    expect(cancellationRule(facts({ paidByCreditNote: 'MAIR/1/26/00003' })).reason).toMatch(/paid from credit note MAIR\/1\/26\/00003/);
    expect(cancellationRule(facts({ creditedTotal: 50 }))).toMatchObject({ allowed: false, creditNoteInstead: true });
    const receipt = cancellationRule(facts({ receiptNos: ['RCT-MAI-000004'] }));
    expect(receipt).toMatchObject({ allowed: false, creditNoteInstead: false });
    expect(receipt.reason).toMatch(/Cancel the receipt on Customers first/);
  });

  it("keeps to the business's stricter day limit", () => {
    expect(cancellationRule(facts({ cancelWithinDays: 45 })).allowed).toBe(true);
    expect(cancellationRule(facts({ cancelWithinDays: 30 })).reason).toMatch(/up to 30 days after/);
  });

  it('lets cashiers cancel only unpaid bills on the day', () => {
    const cashier = { isAdmin: false, today: '2026-10-01' };
    expect(cancellationRule(facts(cashier)).allowed).toBe(true);
    expect(cancellationRule(facts({ ...cashier, paidTotal: 10 })).reason).toMatch(/only an admin/);
    expect(cancellationRule(facts({ ...cashier, today: '2026-10-02' })).reason).toMatch(/earlier day/);
  });
});

let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
let itemId: string;
let customerId: string;
let timeZone: string;
const first14 = `29CANCL${String(Date.now()).slice(-4)}C1Z`;
const GSTIN = first14 + gstinCheckCharacter(first14);

beforeAll(async () => {
  t = await startApp();
  admin = await t.login();
  await t.db.taxpayerTypeChange.deleteMany({});
  ctx = await t.branchWithRegister(admin);
  await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { gstin: GSTIN });
  itemId = (await t.item(ctx.token, ctx.branch.id, { stock: 1000 })).id;
  customerId = (await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Cancel Co' })).id;
  timeZone = (await t.ok('GET', '/business/settings', admin)).timezone;
});
afterAll(async () => {
  await t.ok('PATCH', '/business/settings', admin, { cancelWithinDays: null });
  await t.ok('POST', '/registers/close', ctx.token, { closingBalance: 0 }).catch(() => undefined);
  await t.close();
});

const sell = async (payments: unknown[], customer = customerId, qty = 2) =>
  (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customer, [line(itemId, { qty })], payments))).invoice as { id: string; invoiceNo: string };
/** Moves a bill `days` back (its month then is the one GSTR-1 looks at). */
const backdate = async (id: string, days: number) => {
  const at = new Date(Date.now() - days * 86_400_000);
  await t.db.saleInvoice.update({ where: { id }, data: { createdAt: at } });
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(at).slice(0, 7);
};
const cancel = (id: string, body: Record<string, unknown>, token = ctx.token) => t.call('POST', `/sales/${id}/cancel`, token, { reason: 'Billed twice', ...body });

describe('admins cancelling', () => {
  it('cancel an old paid bill until its GSTR-1 is marked filed, refunding cash from the drawer', async () => {
    const bill = await sell([{ mode: 'CASH', amount: 200 }]);
    // 70 days back: always past the 11th of the next month.
    const period = await backdate(bill.id, 70);
    const check = await t.ok('GET', `/sales/${bill.id}/cancellation`, ctx.token);
    expect(check).toMatchObject({ allowed: true, confirmNotFiled: true, period, walletPaid: 0, refundable: 200, advanceAllowed: true });

    expect((await cancel(bill.id, { gstr1NotFiled: true })).body.message).toMatch(/Say how the 200\.00 paid is given back/);
    expect((await cancel(bill.id, { refundMode: 'CASH' })).body.message).toMatch(/Confirm it is not filed yet/);
    // Cash needs a register open.
    expect((await cancel(bill.id, { refundMode: 'CASH', gstr1NotFiled: true }, admin)).body.message).toMatch(/Open a register/);

    const drawer = (await t.ok('GET', '/registers/current', ctx.token)).expectedCash;
    const stock = await t.onHand(ctx.token, ctx.branch.id, itemId);
    const done = await cancel(bill.id, { refundMode: 'CASH', gstr1NotFiled: true });
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'CANCELLED', invoiceNo: bill.invoiceNo, cancelRefundMode: 'CASH' });
    expect([Number(done.body.cancelRefundAmount), Number(done.body.cancelWalletRestored)]).toEqual([200, 0]);
    expect((await t.ok('GET', '/registers/current', ctx.token)).expectedCash).toBe(drawer - 200);
    expect(await t.onHand(ctx.token, ctx.branch.id, itemId)).toBe(stock + 2);
    const audit = await t.db.auditEvent.findFirst({ where: { action: 'SALE_CANCELLED', entityId: bill.id } });
    expect(audit?.summary).toMatch(/200\.00 refunded in cash: Billed twice \(confirmed .+'s GSTR-1 is not filed\)/);

    // GSTR-1 for that month counts it as cancelled under its own number.
    const gstr1 = await t.ok('GET', `/gst/gstr1?gstin=${GSTIN}&from=${period}&to=${period}`, admin);
    expect(gstr1.summary.documents.invoices.reduce((sum: number, row: { cancel: number }) => sum + row.cancel, 0)).toBeGreaterThanOrEqual(1);
  });

  it('are refused once the month is marked filed, and allowed again when it is unmarked', async () => {
    const bill = await sell([]);
    const period = await backdate(bill.id, 70);
    const marked = await t.ok('POST', '/gst/filings', admin, { gstin: GSTIN, from: period, to: period });
    expect(marked).toMatchObject([{ gstin: GSTIN, period, returnType: 'GSTR1' }]);
    expect((await t.ok('GET', `/gst/filings?gstin=${GSTIN}`, admin)).map((row: { period: string }) => row.period)).toContain(period);

    const check = await t.ok('GET', `/sales/${bill.id}/cancellation`, ctx.token);
    expect(check).toMatchObject({ allowed: false, creditNoteInstead: true });
    const refused = await cancel(bill.id, { gstr1NotFiled: true });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/is marked filed, so .* can't be cancelled; make a credit note instead/);

    expect(await t.ok('POST', '/gst/filings/unmark', admin, { gstin: GSTIN, period })).toEqual({ removed: true });
    expect((await cancel(bill.id, { gstr1NotFiled: true })).status).toBe(200);
    expect(await t.db.auditEvent.count({ where: { action: { in: ['GSTR1_MARKED_FILED', 'GSTR1_UNMARKED_FILED'] }, summary: { contains: GSTIN } } })).toBe(2);
  });

  it("can't mark the current month filed", async () => {
    const thisMonth = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()).slice(0, 7);
    expect((await t.call('POST', '/gst/filings', admin, { gstin: GSTIN, from: thisMonth, to: thisMonth })).status).toBe(400);
  });

  it('put wallet payments back in the wallet, and the rest too when kept as an advance', async () => {
    await t.ok('POST', `/customers/${customerId}/wallet/topup`, ctx.token, { amount: 50, mode: 'CASH' });
    const before = (await t.ok('GET', `/customers/${customerId}/wallet`, ctx.token)).balance;
    const bill = await sell([{ mode: 'WALLET', amount: 50 }, { mode: 'UPI', amount: 150, reference: 'UPI-1' }]);
    expect(await t.ok('GET', `/sales/${bill.id}/cancellation`, ctx.token)).toMatchObject({ walletPaid: 50, refundable: 150 });
    const done = await t.ok('POST', `/sales/${bill.id}/cancel`, ctx.token, { reason: 'Wrong items', refundMode: 'WALLET' });
    expect(done.cancelRefundMode).toBe('WALLET');
    expect([Number(done.cancelWalletRestored), Number(done.cancelRefundAmount)]).toEqual([50, 150]);
    expect((await t.ok('GET', `/customers/${customerId}/wallet`, ctx.token)).balance).toBe(before + 200 - 50);
    expect(await t.db.walletTxn.findFirst({ where: { referenceId: bill.id, type: 'REFUND_CANCEL' } })).toMatchObject({ referenceType: 'SALE_CANCEL' });
  });

  it('refund by UPI with its reference; a buyer not on file has no wallet', async () => {
    const walkInBill = await sell([{ mode: 'CARD', amount: 200 }], ctx.walkIn.id);
    expect((await cancel(walkInBill.id, { refundMode: 'WALLET' })).body.message).toMatch(/no wallet/);
    expect(await t.ok('GET', `/sales/${walkInBill.id}/cancellation`, ctx.token)).toMatchObject({ advanceAllowed: false });
    const done = await t.ok('POST', `/sales/${walkInBill.id}/cancel`, ctx.token, { reason: 'Card charged twice', refundMode: 'UPI', refundReference: ' UTR998 ' });
    expect(done).toMatchObject({ cancelRefundMode: 'UPI', cancelRefundReference: 'UTR998' });
    expect(Number(done.cancelRefundAmount)).toBe(200);
  });

  it('refuse bills with a credit note or paid by a customer receipt', async () => {
    const returned = await sell([{ mode: 'CASH', amount: 200 }]);
    const detail = await t.ok('GET', `/sales/${returned.id}`, ctx.token);
    await t.ok('POST', `/sales/${returned.id}/return`, ctx.token, { lines: [{ saleLineId: detail.lines[0].id, qty: 1 }], refundMode: 'CASH', reason: 'One broken' });
    expect((await cancel(returned.id, { refundMode: 'CASH' })).body.message).toMatch(/already has credit notes/);

    const credit = await sell([]);
    await t.ok('POST', `/customers/${customerId}/receipts?branchId=${ctx.branch.id}`, ctx.token, { amount: 200, mode: 'CASH', invoiceIds: [credit.id] });
    const refused = await cancel(credit.id, { refundMode: 'CASH' });
    expect(refused.status).toBe(400);
    expect(refused.body.message).toMatch(/was paid by receipt .*Cancel the receipt on Customers first/);
  });

  it("keep to the business's day limit", async () => {
    await t.ok('PATCH', '/business/settings', admin, { cancelWithinDays: 5 });
    const bill = await sell([]);
    await backdate(bill.id, 10);
    expect((await cancel(bill.id, { gstr1NotFiled: true })).body.message).toMatch(/up to 5 days after they are made/);
    await t.ok('PATCH', '/business/settings', admin, { cancelWithinDays: null });
    expect((await cancel(bill.id, { gstr1NotFiled: true })).status).toBe(200);
  });
});
