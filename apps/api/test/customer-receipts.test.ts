import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Customer receipts (khata payments): money received against what a customer owes on credit
// bills, paying them oldest first (or the ones picked), with any extra kept as an advance.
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
  itemId = (await t.item(ctx.token, ctx.branch.id, { sellPrice: 20000, stock: 100 })).id;
});
afterAll(async () => {
  await t.close();
});

const newCustomer = async (name: string) => (await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name, paymentTermsDays: 30 })).id as string;
/** A credit bill for 20,000 per unit. */
const creditBill = async (customerId: string, qty = 1) =>
  (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(itemId, { qty, rate: 20000 })], []))).invoice as { id: string; invoiceNo: string };
const outstanding = async (customerId: string) => (await t.ok('GET', `/customers/${customerId}/account`, ctx.token)).outstanding as number;
const bill = (id: string) => t.db.saleInvoice.findUniqueOrThrow({ where: { id }, select: { paidTotal: true, status: true } });
const receive = (customerId: string, body: Record<string, unknown>, token = ctx.token) =>
  t.call('POST', `/customers/${customerId}/receipts?branchId=${ctx.branch.id}`, token, body);

describe('customer receipts', () => {
  it("pay a customer's bills oldest first: five bills of 20,000, 20,000 received, 80,000 left", async () => {
    const customerId = await newCustomer('Khata Stores');
    const bills = [];
    for (let i = 0; i < 5; i += 1) bills.push(await creditBill(customerId));
    expect(await outstanding(customerId)).toBe(100000);

    const res = await receive(customerId, { amount: 20000, mode: 'UPI', reference: 'UTR123', note: 'Collected by Ravi' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      amount: 20000,
      mode: 'UPI',
      reference: 'UTR123',
      note: 'Collected by Ravi',
      advance: 0,
      outstandingAfter: 80000,
      allocations: [{ invoiceId: bills[0].id, invoiceNo: bills[0].invoiceNo, amount: 20000 }]
    });
    expect(await outstanding(customerId)).toBe(80000);
    expect(await bill(bills[0].id)).toMatchObject({ status: 'SETTLED' });
    expect(await bill(bills[1].id)).toMatchObject({ status: 'DRAFT' });

    // A part payment spreads over the oldest bills still owing.
    const part = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 30000, mode: 'CHEQUE', reference: '000451' });
    expect(part.allocations.map((a: { amount: number }) => a.amount)).toEqual([20000, 10000]);
    expect(await bill(bills[2].id)).toMatchObject({ status: 'PARTIALLY_SETTLED' });
    expect(Number((await bill(bills[2].id)).paidTotal)).toBe(10000);
    expect(await outstanding(customerId)).toBe(50000);

    // The statement shows each receipt once, with what it paid.
    const statement = await t.ok('GET', `/customers/${customerId}/statement?from=${today()}&to=${today()}`, ctx.token);
    const payments = statement.entries.filter((e: { kind: string }) => e.kind === 'PAYMENT');
    expect(payments.map((e: { reference: string; credit: number }) => [e.reference, e.credit])).toEqual([
      [res.body.receiptNo, 20000],
      [part.receiptNo, 30000]
    ]);
    expect(payments[1].detail).toContain('cheque 000451');
    expect(statement.closingBalance).toBe(50000);
  });

  it('keep what is left over as an advance in the wallet', async () => {
    const customerId = await newCustomer('Advance Traders');
    await creditBill(customerId);
    const res = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 25000, mode: 'BANK_TRANSFER' });
    expect(res).toMatchObject({ advance: 5000, outstandingAfter: 0 });
    expect((await t.ok('GET', `/customers/${customerId}/wallet`, ctx.token)).balance).toBe(5000);
    const statement = await t.ok('GET', `/customers/${customerId}/statement?from=${today()}&to=${today()}`, ctx.token);
    expect(statement.closingBalance).toBe(0);
    expect(statement.entries.find((e: { kind: string }) => e.kind === 'PAYMENT')).toMatchObject({ credit: 20000, detail: expect.stringContaining('kept as advance') });
  });

  it('pay only the bills picked, in the order picked', async () => {
    const customerId = await newCustomer('Picky Mart');
    const [first, second] = [await creditBill(customerId), await creditBill(customerId)];
    const res = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 20000, mode: 'CASH', invoiceIds: [second.id] });
    expect(res.allocations).toEqual([{ invoiceId: second.id, invoiceNo: second.invoiceNo, amount: 20000 }]);
    expect(await bill(first.id)).toMatchObject({ status: 'DRAFT' });

    const other = await newCustomer('Someone Else');
    expect((await receive(other, { amount: 100, mode: 'UPI', invoiceIds: [first.id] })).status).toBe(400);
  });

  it('count in the register they were taken on; cash needs one', async () => {
    const customerId = await newCustomer('Drawer Cash');
    await creditBill(customerId);
    const before = await t.ok('GET', '/registers/current', ctx.token);
    await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 1500, mode: 'CASH' });
    await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 700, mode: 'UPI' });
    const after = await t.ok('GET', '/registers/current', ctx.token);
    expect(after.cashSales - before.cashSales).toBe(1500);
    expect(after.expectedCash - before.expectedCash).toBe(1500);
    expect(after.upiSales - before.upiSales).toBe(700);

    // Away from a register (signed in, none open): no cash, other modes fine.
    const cash = await receive(customerId, { amount: 100, mode: 'CASH' }, admin);
    expect(cash.status).toBe(400);
    expect(cash.body.message).toMatch(/open a register/);
    expect((await receive(customerId, { amount: 100, mode: 'BANK_TRANSFER' }, admin)).status).toBe(200);
  });

  it('are refused for the walk-in customer', async () => {
    expect((await receive(ctx.walkIn.id, { amount: 100, mode: 'UPI' })).status).toBe(400);
  });

  it('are cancelled by admins only: the bills owe again and the advance leaves the wallet', async () => {
    const customerId = await newCustomer('Mistake & Co');
    const only = await creditBill(customerId);
    const receipt = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 21000, mode: 'CASH' });
    const cashBefore = (await t.ok('GET', '/registers/current', ctx.token)).cashSales;

    const cashier = await t.cashierWithRegister(admin, ctx.branch.id);
    expect((await t.call('POST', `/customers/${customerId}/receipts/${receipt.id}/cancel`, cashier.token, { reason: 'Wrong customer' })).status).toBe(403);

    const cancelled = await t.ok('POST', `/customers/${customerId}/receipts/${receipt.id}/cancel`, ctx.token, { reason: 'Wrong customer' });
    expect(cancelled).toMatchObject({ cancelReason: 'Wrong customer', outstandingAfter: 20000 });
    expect(cancelled.cancelledAt).toBeTruthy();
    expect(await bill(only.id)).toMatchObject({ status: 'DRAFT' });
    expect((await t.ok('GET', `/customers/${customerId}/wallet`, ctx.token)).balance).toBe(0);
    expect((await t.ok('GET', '/registers/current', ctx.token)).cashSales).toBe(cashBefore - 21000);
    expect((await t.call('POST', `/customers/${customerId}/receipts/${receipt.id}/cancel`, ctx.token, { reason: 'Again' })).status).toBe(400);

    const statement = await t.ok('GET', `/customers/${customerId}/statement?from=${today()}&to=${today()}`, ctx.token);
    expect(statement.entries.filter((e: { kind: string }) => e.kind === 'PAYMENT')).toEqual([]);
    const listed = await t.ok('GET', `/customers/${customerId}/receipts`, ctx.token);
    expect(listed).toHaveLength(1);
    expect(listed[0].cancelReason).toBe('Wrong customer');
  });

  it("can't be cancelled once their advance is spent", async () => {
    const customerId = await newCustomer('Spent Advance');
    const receipt = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 500, mode: 'UPI' });
    expect(receipt.advance).toBe(500);
    await t.ok('POST', `/customers/${customerId}/wallet/adjust?branchId=${ctx.branch.id}`, admin, { amount: -500, reason: 'Used up for the test' });
    const res = await t.call('POST', `/customers/${customerId}/receipts/${receipt.id}/cancel`, ctx.token, { reason: 'Mistake' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/spent/);
  });
});

describe('opening balances', () => {
  const setOpening = (customerId: string, body: Record<string, unknown>, token = ctx.token) =>
    t.call('PUT', `/customers/${customerId}/opening-balance?branchId=${ctx.branch.id}`, token, body);
  const daysAgo = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(Date.now() - days * 24 * 60 * 60 * 1000));

  it('count in what the customer owes, ageing and the statement, and are paid first', async () => {
    const customerId = await newCustomer('Paper Khata');
    const cashier = await t.cashierWithRegister(admin, ctx.branch.id);
    expect((await setOpening(customerId, { amount: 5000, asOf: daysAgo(45) }, cashier.token)).status).toBe(403);
    expect((await setOpening(customerId, { amount: 5000, asOf: daysAgo(-2) })).status).toBe(400);
    expect((await setOpening(customerId, { amount: 5000, asOf: daysAgo(45), note: 'From the old register' })).body).toMatchObject({ amount: 5000, paid: 0, asOf: daysAgo(45) });

    const account = await t.ok('GET', `/customers/${customerId}/account`, ctx.token);
    expect(account).toMatchObject({ outstanding: 5000, overdue: 0, openingBalance: { amount: 5000, paid: 0, note: 'From the old register' } });
    const ageing = await t.ok('GET', `/customers/ageing?branchId=${ctx.branch.id}`, ctx.token);
    expect(ageing.rows.find((r: { customerId: string }) => r.customerId === customerId)).toMatchObject({ days31to60: 5000, total: 5000 });

    // A new bill, then 6,000 received: the opening balance first, then 1,000 of the bill.
    const fresh = await creditBill(customerId);
    const receipt = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 6000, mode: 'UPI' });
    expect(receipt.allocations).toEqual([
      { invoiceId: null, invoiceNo: 'Opening balance', amount: 5000 },
      { invoiceId: fresh.id, invoiceNo: fresh.invoiceNo, amount: 1000 }
    ]);
    expect(receipt.outstandingAfter).toBe(19000);

    const statement = await t.ok('GET', `/customers/${customerId}/statement?from=${daysAgo(60)}&to=${today()}`, ctx.token);
    expect(statement.entries[0]).toMatchObject({ kind: 'OPENING', debit: 5000, detail: 'From the old register', balance: 5000 });
    expect(statement.entries.find((e: { kind: string }) => e.kind === 'PAYMENT').detail).toContain('for opening balance, ');
    expect(statement.closingBalance).toBe(19000);
    // From after its date, it is in the statement's opening figure.
    expect((await t.ok('GET', `/customers/${customerId}/statement?from=${daysAgo(10)}&to=${today()}`, ctx.token)).openingBalance).toBe(5000);

    // Can't go below what has been paid off it; cancelling the receipt makes it owe again.
    expect((await setOpening(customerId, { amount: 4000, asOf: daysAgo(45) })).status).toBe(400);
    await t.ok('POST', `/customers/${customerId}/receipts/${receipt.id}/cancel`, ctx.token, { reason: 'Bounced' });
    expect(await outstanding(customerId)).toBe(25000);
    expect((await setOpening(customerId, { amount: 4000, asOf: daysAgo(45) })).status).toBe(200);
    expect(await outstanding(customerId)).toBe(24000);
  });

  it('can be picked like a bill, and count against the credit limit', async () => {
    const customerId = (await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Limited Khata', creditLimit: 30000 })).id;
    await setOpening(customerId, { amount: 15000, asOf: daysAgo(5) });
    const bill = await creditBill(customerId);
    const openingId = (await t.db.customerOpeningBalance.findUniqueOrThrow({ where: { customerId } })).id;
    const res = await t.ok('POST', `/customers/${customerId}/receipts`, ctx.token, { amount: 25000, mode: 'CHEQUE', invoiceIds: [bill.id, openingId] });
    expect(res.allocations.map((a: { invoiceNo: string; amount: number }) => [a.invoiceNo, a.amount])).toEqual([
      [bill.invoiceNo, 20000],
      ['Opening balance', 5000]
    ]);

    // 10,000 still owed on the opening balance: a cashier can't bill 30,000 more on credit.
    const cashier = await t.cashierWithRegister(admin, ctx.branch.id);
    const over = await t.call('POST', '/sales/checkout', cashier.token, checkoutBody(ctx.branch.id, customerId, [line(itemId, { qty: 1, rate: 20000 })], []));
    expect(over.status).toBe(200);
    const past = await t.call('POST', '/sales/checkout', cashier.token, checkoutBody(ctx.branch.id, customerId, [line(itemId, { qty: 1, rate: 20000 })], []));
    expect(past.status).toBe(400);
  });
});
