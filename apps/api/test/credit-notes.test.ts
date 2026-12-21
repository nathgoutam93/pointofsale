import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Credit notes (returns): after what is owed on the bill, the rest comes off the customer's other
// unpaid bills, then is handed back, kept as an advance, or kept for replacement goods.
let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
let itemId: string;
let timeZone: string;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

beforeAll(async () => {
  t = await startApp();
  admin = await t.login();
  timeZone = (await t.ok('GET', '/business/settings', admin)).timezone;
  ctx = await t.branchWithRegister(admin);
  itemId = (await t.item(ctx.token, ctx.branch.id, { sellPrice: 1000, stock: 100 })).id;
});
afterAll(async () => {
  await t.close();
});

type Bill = { id: string; invoiceNo: string; lines: Array<{ id: string }> };
const newCustomer = async (name: string) => (await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name })).id as string;
const sell = async (customerId: string, qty: number, paid: number) =>
  (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(itemId, { qty, rate: 1000 })], paid > 0 ? [{ mode: 'CASH', amount: paid }] : []))).invoice as Bill;
const creditNote = (bill: Bill, qty: number, refundMode: string, extra: Record<string, unknown> = {}) =>
  t.call('POST', `/sales/${bill.id}/return`, ctx.token, { lines: [{ saleLineId: bill.lines[0].id, qty }], refundMode, reason: 'Damaged', ...extra });
const MONEY = ['totalAmount', 'dueAdjusted', 'otherBillsAdjusted', 'refundAmount', 'replacementUsed'];
const money = (body: Record<string, unknown>) => Object.fromEntries(Object.entries(body).map(([k, v]) => [k, MONEY.includes(k) ? Number(v) : v]));
const owed = async (customerId: string) => (await t.ok('GET', `/customers/${customerId}/account`, ctx.token)).outstanding as number;

describe('credit notes', () => {
  it("come off the customer's other unpaid bills before anything is handed back", async () => {
    const customerId = await newCustomer('Credit Note Traders');
    await t.ok('PUT', `/customers/${customerId}/opening-balance?branchId=${ctx.branch.id}`, admin, { amount: 500, asOf: today() });
    const unpaid = await sell(customerId, 2, 0); // 2,000 owed
    const paid = await sell(customerId, 3, 3000); // paid in full
    expect(await owed(customerId)).toBe(2500);

    // 2 of the paid bill come back: 2,000 off the opening balance (500), then the unpaid bill (1,500).
    const res = await creditNote(paid, 2, 'CASH');
    expect(res.status).toBe(201);
    expect(money(res.body)).toMatchObject({ totalAmount: 2000, dueAdjusted: 0, otherBillsAdjusted: 2000, refundAmount: 0 });
    expect(await owed(customerId)).toBe(500);
    const detail = await t.ok('GET', `/returns/${res.body.id}`, ctx.token);
    expect(detail.otherBills).toEqual([
      { invoiceNo: 'Opening balance', amount: '500' },
      { invoiceNo: unpaid.invoiceNo, amount: '1500' }
    ]);
    expect(detail).toMatchObject({ saleInvoiceNo: paid.invoiceNo, customerName: 'Credit Note Traders' });
    expect(detail.saleInvoiceDate).toBeTruthy();

    // The statement shows the note once, with what it took off.
    const statement = await t.ok('GET', `/customers/${customerId}/statement?from=${today()}&to=${today()}`, ctx.token);
    const note = statement.entries.find((e: { kind: string }) => e.kind === 'RETURN');
    expect(note).toMatchObject({ reference: res.body.returnNo, credit: 2000, detail: expect.stringContaining(`off opening balance, ${unpaid.invoiceNo}`) });
    expect(statement.closingBalance).toBe(500);

    // The last one: 500 still owed elsewhere, then 500 handed back by UPI with its reference.
    const cashBefore = (await t.ok('GET', '/registers/current', ctx.token)).cashRefunds;
    const last = await creditNote(paid, 1, 'UPI', { refundReference: 'UPI-REF-9' });
    expect(money(last.body)).toMatchObject({ otherBillsAdjusted: 500, refundAmount: 500, refundMode: 'UPI', refundReference: 'UPI-REF-9' });
    expect(await owed(customerId)).toBe(0);
    expect((await t.ok('GET', '/registers/current', ctx.token)).cashRefunds).toBe(cashBefore);
  });

  it('keep the rest as an advance for named customers only', async () => {
    const customerId = await newCustomer('Advance Mart');
    const bill = await sell(customerId, 1, 1000);
    expect(money((await creditNote(bill, 1, 'WALLET')).body)).toMatchObject({ refundAmount: 1000, refundMode: 'WALLET' });
    expect((await t.ok('GET', `/customers/${customerId}/wallet`, ctx.token)).balance).toBe(1000);

    const walkInBill = await sell(ctx.walkIn.id, 1, 1000);
    expect((await creditNote(walkInBill, 1, 'WALLET')).status).toBe(400);
  });

  it('kept for replacement pay for a later bill, once', async () => {
    const bill = await sell(ctx.walkIn.id, 2, 2000);
    const note = await creditNote(bill, 1, 'REPLACEMENT');
    expect(money(note.body)).toMatchObject({ refundAmount: 1000, refundMode: 'REPLACEMENT', replacementUsed: 0 });
    const cashBefore = (await t.ok('GET', '/registers/current', ctx.token)).expectedCash;

    // A replacement costing 2,000: 1,000 from the credit note, 1,000 in cash.
    const replacement = await t.call(
      'POST',
      '/sales/checkout',
      ctx.token,
      checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(itemId, { qty: 2, rate: 1000 })], [
        { mode: 'CREDIT_NOTE', amount: 1000, reference: note.body.returnNo },
        { mode: 'CASH', amount: 1000 }
      ])
    );
    expect(replacement.status).toBe(200);
    expect(replacement.body.invoice.status).toBe('SETTLED');
    expect(Number((await t.ok('GET', `/returns/${note.body.id}`, ctx.token)).replacementUsed)).toBe(1000);
    expect((await t.ok('GET', '/registers/current', ctx.token)).expectedCash).toBe(cashBefore + 1000);

    // Used up: it can't pay again.
    const again = await t.call('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(itemId, { qty: 1, rate: 1000 })], [{ mode: 'CREDIT_NOTE', amount: 1, reference: note.body.returnNo }]));
    expect(again.status).toBe(400);
    expect(again.body.message).toMatch(/less than/);
  });

  it("can't be used for another customer, more than is due, or without a number", async () => {
    const bill = await sell(ctx.walkIn.id, 1, 1000);
    const note = (await creditNote(bill, 1, 'REPLACEMENT')).body;
    const someone = await newCustomer('Someone Else');
    const pay = (customerId: string, payments: unknown[], rate = 1000) =>
      t.call('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(itemId, { qty: 1, rate })], payments));

    expect((await pay(someone, [{ mode: 'CREDIT_NOTE', amount: 500, reference: note.returnNo }])).body.message).toMatch(/another customer/);
    expect((await pay(ctx.walkIn.id, [{ mode: 'CREDIT_NOTE', amount: 1000, reference: note.returnNo }], 500)).status).toBe(400);
    expect((await pay(ctx.walkIn.id, [{ mode: 'CREDIT_NOTE', amount: 500 }])).status).toBe(400);
    const cashNote = (await creditNote(await sell(ctx.walkIn.id, 1, 1000), 1, 'CASH')).body;
    expect((await pay(ctx.walkIn.id, [{ mode: 'CREDIT_NOTE', amount: 500, reference: cashNote.returnNo }])).body.message).toMatch(/replacement/);
    // Nothing was used by the refused bills.
    expect(Number((await t.ok('GET', `/returns/${note.id}`, ctx.token)).replacementUsed)).toBe(0);
  });
});
