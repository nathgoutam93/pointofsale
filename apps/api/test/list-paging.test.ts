import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Lists that grow with every sale come a page at a time, newest first, filtered on the server.
let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
let itemId: string;
let customerId: string;
beforeAll(async () => {
  t = await startApp();
  admin = await t.login();
  ctx = await t.branchWithRegister(admin);
  itemId = (await t.item(ctx.token, ctx.branch.id, { stock: 500 })).id;
  customerId = (await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Paging Patel' })).id;
});
afterAll(async () => { await t.close(); });

type Row = { id: string; createdAt: string; invoiceNo?: string; status?: string };
const pageAfter = (rows: Row[]) => {
  const last = rows[rows.length - 1];
  return `&before=${encodeURIComponent(last.createdAt)}&beforeId=${last.id}`;
};

describe('list paging', () => {
  it('pages through sales newest first, with no bill skipped or repeated', async () => {
    const made: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      made.push((await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(itemId)], [{ mode: 'CASH', amount: 100 }]))).invoice.id);
    }
    // Two made in the same millisecond still page apart cleanly.
    const same = (await t.db.saleInvoice.findUniqueOrThrow({ where: { id: made[3] } })).createdAt;
    await t.db.saleInvoice.update({ where: { id: made[4] }, data: { createdAt: same } });

    const seen: string[] = [];
    let page: Row[] = await t.ok('GET', `/sales?branchId=${ctx.branch.id}&limit=3`, ctx.token);
    while (page.length > 0) {
      seen.push(...page.map((row) => row.id));
      page = page.length === 3 ? await t.ok('GET', `/sales?branchId=${ctx.branch.id}&limit=3${pageAfter(page)}`, ctx.token) : [];
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.filter((id) => made.includes(id)).sort()).toEqual([...made].sort());
  });

  it('filters sales by search, status, money owed and customer', async () => {
    const credit = (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(itemId)], []))).invoice;
    const list = (query: string) => t.ok<Row[]>('GET', `/sales?branchId=${ctx.branch.id}&${query}`, ctx.token);

    expect((await list('search=paging patel')).map((row) => row.id)).toEqual([credit.id]);
    expect((await list(`search=${encodeURIComponent(credit.invoiceNo)}`)).map((row) => row.id)).toEqual([credit.id]);
    expect((await list('owed=true')).map((row) => row.id)).toEqual([credit.id]);
    expect((await list('owed=false')).some((row) => row.id === credit.id)).toBe(false);
    expect((await list(`customerId=${customerId}`)).map((row) => row.id)).toEqual([credit.id]);
    expect((await list('status=DRAFT')).every((row) => row.status === 'DRAFT')).toBe(true);
    expect((await t.call('GET', `/sales?branchId=${ctx.branch.id}&owed=yes`, ctx.token)).status).toBe(400);
    expect((await t.call('GET', `/sales?branchId=${ctx.branch.id}&limit=5000`, ctx.token)).status).toBe(400);
  });

  it('pages returns and stock movements', async () => {
    for (let i = 0; i < 3; i += 1) {
      const sale = (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(itemId)], [{ mode: 'CASH', amount: 100 }]))).invoice;
      await t.ok('POST', `/sales/${sale.id}/return`, ctx.token, { lines: [{ saleLineId: sale.lines[0].id, qty: 1 }], refundMode: 'CASH', reason: 'Paging test' });
    }
    const first: Row[] = await t.ok('GET', `/returns?branchId=${ctx.branch.id}&limit=2`, ctx.token);
    const second: Row[] = await t.ok('GET', `/returns?branchId=${ctx.branch.id}&limit=2${pageAfter(first)}`, ctx.token);
    expect(first).toHaveLength(2);
    expect(second.length).toBeGreaterThanOrEqual(1);
    expect(second.some((row) => first.some((seen) => seen.id === row.id))).toBe(false);

    const movements: Row[] = await t.ok('GET', `/stock/ledger?branchId=${ctx.branch.id}&itemId=${itemId}&limit=4`, ctx.token);
    expect(movements).toHaveLength(4);
    const older: Row[] = await t.ok('GET', `/stock/ledger?branchId=${ctx.branch.id}&itemId=${itemId}&limit=4${pageAfter(movements)}`, ctx.token);
    expect(Date.parse(older[0].createdAt)).toBeLessThanOrEqual(Date.parse(movements[3].createdAt));
    expect(older.some((row) => movements.some((seen) => seen.id === row.id))).toBe(false);
  });
});

describe('lists over years', () => {
  it('find a bill from two years ago by its number, and narrow sales, credit notes and purchases to a financial year', async () => {
    const sell = async () => (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(itemId)], [{ mode: 'CASH', amount: 100 }]))).invoice;
    const old = await sell();
    const recent = await sell();
    // The old bill and a credit note against it, two financial years back (FY 2024-25).
    const credit = await t.ok('POST', `/sales/${old.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Damaged', lines: [{ saleLineId: old.lines[0].id, qty: 1 }] });
    const then = new Date('2024-11-15T06:30:00Z');
    await t.db.saleInvoice.update({ where: { id: old.id }, data: { createdAt: then } });
    await t.db.returnInvoice.update({ where: { id: credit.id }, data: { createdAt: then } });

    // Search reaches every year.
    const found: Row[] = await t.ok('GET', `/sales?branchId=${ctx.branch.id}&search=${old.invoiceNo}`, ctx.token);
    expect(found.map((row) => row.id)).toEqual([old.id]);
    // A financial year holds only its own bills.
    const fy = '&from=2024-04-01&to=2025-03-31';
    expect((await t.ok('GET', `/sales?branchId=${ctx.branch.id}${fy}`, ctx.token)).map((row: Row) => row.id)).toEqual([old.id]);
    const sinceThen: Row[] = await t.ok('GET', `/sales?branchId=${ctx.branch.id}&from=2025-04-01`, ctx.token);
    expect(sinceThen.some((row) => row.id === recent.id) && !sinceThen.some((row) => row.id === old.id)).toBe(true);
    // The day itself, in the business time zone.
    expect((await t.ok('GET', `/sales?branchId=${ctx.branch.id}&from=2024-11-15&to=2024-11-15`, ctx.token)).map((row: Row) => row.id)).toEqual([old.id]);
    expect((await t.ok('GET', `/returns?branchId=${ctx.branch.id}${fy}`, ctx.token)).map((row: Row) => row.id)).toEqual([credit.id]);
    expect((await t.call('GET', `/sales?branchId=${ctx.branch.id}&from=2025-01-01&to=2024-01-01`, ctx.token)).status).toBe(400);

    // Purchases page and narrow the same way.
    const buy = (no: string) => t.ok('POST', '/purchases', ctx.token, { branchId: ctx.branch.id, supplierName: 'Years Supplier', supplierInvoiceNo: no, lines: [{ itemId, qty: 1, unitCost: 10 }] });
    const first = await buy('YS-OLD');
    const second = await buy('YS-NEW');
    await t.db.purchase.update({ where: { id: first.id }, data: { createdAt: then } });
    expect((await t.ok('GET', `/purchases?branchId=${ctx.branch.id}${fy}`, ctx.token)).map((row: Row) => row.id)).toEqual([first.id]);
    expect((await t.ok('GET', `/purchases?branchId=${ctx.branch.id}&search=ys-new`, ctx.token)).map((row: Row) => row.id)).toEqual([second.id]);
    const page: Row[] = await t.ok('GET', `/purchases?branchId=${ctx.branch.id}&limit=1`, ctx.token);
    expect(page.map((row) => row.id)).toEqual([second.id]);
    expect((await t.ok('GET', `/purchases?branchId=${ctx.branch.id}&limit=1${pageAfter(page)}`, ctx.token)).map((row: Row) => row.id)).toEqual([first.id]);
  });
});
