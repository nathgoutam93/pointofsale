import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gstinCheckCharacter } from '@pos/contracts';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// The GSTR-9 working report: FY 2025-26 of one GSTIN, from backdated sales, a credit note, a
// purchase and goods sent back, checked against the monthly GSTR-1 and GSTR-3B it is built from.
let t: TestApp;
let admin: string;
const gstin = (prefix: string) => {
  const first14 = `${prefix}${String(Date.now()).slice(-4)}N1Z`;
  return first14 + gstinCheckCharacter(first14);
};
const OURS = gstin('29ANNUL');
const BUYER = gstin('27ANNBY');
const SUPPLIER = gstin('29ANNSP');
const at = (day: string) => new Date(`${day}T06:30:00Z`);

beforeAll(async () => {
  t = await startApp();
  admin = await t.login();
  await t.db.taxpayerTypeChange.deleteMany({});
  const ctx = await t.branchWithRegister(admin);
  await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { gstin: OURS });
  const phone = await t.ok('POST', '/items', ctx.token, { code: `N${randomUUID().slice(0, 8)}`, name: 'Phone', uom: 'NOS', sellPrice: 1000, taxRate: 18, hsnCode: '8517' });
  const rice = await t.ok('POST', '/items', ctx.token, { code: `R${randomUUID().slice(0, 8)}`, name: 'Rice', uom: 'Kg', sellPrice: 50, taxRate: 0, supplyType: 'EXEMPT', hsnCode: '1006' });
  for (const item of [phone, rice]) await t.ok('POST', '/stock/opening', ctx.token, { branchId: ctx.branch.id, itemId: item.id, qty: 100 });
  const buyer = await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Annual Traders', gstin: BUYER, address: '1 Ring Road, Pune' });
  const sell = async (customerId: string, lines: unknown[], total: number, day: string, extra: Record<string, unknown> = {}) => {
    const { invoice } = await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, lines, [{ mode: 'CASH', amount: total }], extra));
    return { ...invoice, day };
  };
  // June 2025: 2 phones over the counter (2000 + 180 + 180) and 4 kg rice (200, exempt).
  const counter = await sell(ctx.walkIn.id, [line(phone.id, { qty: 2, rate: 1000, taxRate: 18 }), line(rice.id, { qty: 4, rate: 50, taxRate: 0 })], 2560, '2025-06-10');
  // January 2026: 3 phones to a registered buyer in Maharashtra (3000 + 540 IGST).
  const b2b = await sell(buyer.id, [line(phone.id, { qty: 3, rate: 1000, taxRate: 18 })], 3540, '2026-01-10', { placeOfSupplyStateCode: '27' });
  // A credit note on each: 1 phone back from the counter (June) and from the buyer (February).
  const counterNote = await t.ok('POST', `/sales/${counter.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Faulty', lines: [{ saleLineId: counter.lines[0].id, qty: 1 }] });
  await t.db.returnInvoice.update({ where: { id: counterNote.id }, data: { createdAt: at('2025-06-12') } });
  const b2bNote = await t.ok('POST', `/sales/${b2b.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Faulty', lines: [{ saleLineId: b2b.lines[0].id, qty: 1 }] });
  await t.db.returnInvoice.update({ where: { id: b2bNote.id }, data: { createdAt: at('2026-02-03') } });
  // Backdated once the credit notes are made (a credit note this late would be refused).
  for (const sale of [counter, b2b]) await t.db.saleInvoice.update({ where: { id: sale.id }, data: { createdAt: at(sale.day) } });
  // A sale this year is no part of FY 2025-26.
  await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(phone.id, { rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 1180 }]));

  // Bought in August 2025: 10 phones at 500 + 18% (900 ITC); 2 sent back in September (180 reversed).
  const supplier = await t.ok('POST', '/suppliers', admin, { name: `Annual Supplies ${randomUUID().slice(0, 6)}`, gstin: SUPPLIER });
  const purchase = await t.ok('POST', '/purchases', ctx.token, { branchId: ctx.branch.id, supplierId: supplier.id, supplierInvoiceNo: 'AS-1', supplierInvoiceDate: '2025-08-05', lines: [{ itemId: phone.id, qty: 10, unitCost: 500, taxRate: 18 }] });
  await t.db.purchase.update({ where: { id: purchase.id }, data: { createdAt: at('2025-08-05') } });
  const back = await t.ok('POST', `/purchases/${purchase.id}/returns`, ctx.token, { lines: [{ purchaseLineId: purchase.lines[0].id, qty: 2 }], reason: 'Damaged' });
  await t.db.purchaseReturn.update({ where: { id: back.id }, data: { createdAt: at('2025-09-02') } });
});
afterAll(async () => { await t.close(); });

const report = () => t.ok('GET', `/gst/gstr9?gstin=${OURS}&fy=2025`, admin);

describe('GSTR-9 working report', () => {
  it('totals outward supplies, credit notes and exempt sales for the year (Tables 4 and 5)', async () => {
    const r = await report();
    expect(r).toMatchObject({ gstin: OURS, fy: 2025, from: '2025-04', to: '2026-03' });
    // B2C: 2 phones less the 1 returned (B2C small returns are netted, as in GSTR-1).
    expect(r.table4.b2c).toEqual({ txval: 1000, iamt: 0, camt: 90, samt: 90 });
    expect(r.table4.b2b).toEqual({ txval: 3000, iamt: 540, camt: 0, samt: 0 });
    expect(r.table4.creditNotes).toEqual({ txval: 1000, iamt: 180, camt: 0, samt: 0 });
    expect(r.table4.net).toEqual({ txval: 3000, iamt: 360, camt: 90, samt: 90 });
    expect(r.table5).toEqual({ nil: 0, exempt: 200, nonGst: 0, total: 200, turnover: 3200 });
    expect(r.taxPayable).toEqual({ iamt: 360, camt: 90, samt: 90 });
  });

  it('takes ITC from the purchases and reverses it on goods sent back (Tables 6 and 7)', async () => {
    const r = await report();
    expect(r.table6).toEqual({ purchases: 1, taxable: 5000, itc: { iamt: 0, camt: 450, samt: 450 } });
    expect(r.table7).toEqual({ purchaseReturns: 1, reversed: { iamt: 0, camt: 90, samt: 90 } });
    expect(r.netItc).toEqual({ iamt: 0, camt: 360, samt: 360 });
  });

  it('summarises HSN both ways, and splits the year by month to match the monthly returns', async () => {
    const r = await report();
    expect(r.hsnOutward).toEqual([
      expect.objectContaining({ hsn_sc: '1006', qty: 4, rt: 0, txval: 200 }),
      expect.objectContaining({ hsn_sc: '8517', qty: 3, rt: 18, txval: 3000, iamt: 360, camt: 90, samt: 90 })
    ]);
    expect(r.hsnInward).toEqual([expect.objectContaining({ hsn_sc: '8517', qty: 10, rt: 18, txval: 5000, camt: 450, samt: 450 })]);
    expect(r.months.map((m: { month: string }) => m.month)).toEqual([
      '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'
    ]);
    const byMonth = Object.fromEntries(r.months.map((m: { month: string }) => [m.month, m]));
    expect(byMonth['2025-06']).toMatchObject({ taxable: 1000, tax: 180, creditNotes: 0, exempt: 200, itc: 0 });
    expect(byMonth['2025-08']).toMatchObject({ itc: 900 });
    expect(byMonth['2025-09']).toMatchObject({ itc: -180 });
    expect(byMonth['2026-01']).toMatchObject({ taxable: 3000, tax: 540 });
    expect(byMonth['2026-02']).toMatchObject({ taxable: -1000, tax: -180, creditNotes: 1000 });
    // The months add up to the year, and each matches that month's GSTR-1.
    expect(r.months.reduce((sum: number, m: { taxable: number }) => sum + m.taxable, 0)).toBe(r.table4.net.txval);
    const june = await t.ok('GET', `/gst/gstr1?gstin=${OURS}&from=2025-06&to=2025-06`, admin);
    expect(june.summary.b2cs.reduce((sum: number, row: { txval: number }) => sum + row.txval, 0)).toBe(1000);
  });

  it('is for admins, for a year that has started', async () => {
    expect((await t.call('GET', `/gst/gstr9?gstin=${OURS}&fy=2099`, admin)).status).toBe(400);
    const ctx = await t.branchWithRegister(admin);
    const cashier = await t.cashierWithRegister(admin, ctx.branch.id);
    expect((await t.call('GET', `/gst/gstr9?gstin=${OURS}&fy=2025`, cashier.token)).status).toBe(403);
  });
});
