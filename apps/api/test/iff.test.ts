import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gstinCheckCharacter } from '@pos/contracts';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Quarterly (QRMP) filers: IFF for the quarter's first two months holds their B2B invoices and
// credit notes; the quarter's GSTR-1 then leaves those out. Here July-September 2026.
let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
const gstin = (prefix: string) => {
  const first14 = `${prefix}${String(Date.now()).slice(-4)}Q1Z`;
  return first14 + gstinCheckCharacter(first14);
};
const SELLER = gstin('29QRMPS');
const BUYER = gstin('27QRMPB');
const july = new Date('2026-07-10T06:30:00Z');
const august = new Date('2026-08-10T06:30:00Z');
const september = new Date('2026-09-10T06:30:00Z');
let b2bJuly: { id: string; invoiceNo: string; lines: Array<{ id: string }> };
let b2cJuly: { id: string; invoiceNo: string };
let b2bAugust: { id: string; invoiceNo: string };
let b2bSeptember: { id: string; invoiceNo: string };
let julyNote: { id: string; returnNo: string };

beforeAll(async () => {
  t = await startApp();
  admin = await t.login();
  await t.db.taxpayerTypeChange.deleteMany({});
  ctx = await t.branchWithRegister(admin);
  await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { gstin: SELLER });
  const phone = await t.ok('POST', '/items', ctx.token, { code: `Q${randomUUID().slice(0, 8)}`, name: 'Phone', uom: 'NOS', sellPrice: 1000, taxRate: 18, hsnCode: '8517' });
  await t.ok('POST', '/stock/opening', ctx.token, { branchId: ctx.branch.id, itemId: phone.id, qty: 100 });
  const buyer = await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Rao Traders', gstin: BUYER, address: '12 MG Road, Pune' });
  const sell = async (customerId: string, at: Date, extra: Record<string, unknown> = {}) => {
    const { invoice } = await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(phone.id, { qty: 2, rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 2360 }], extra));
    await t.db.saleInvoice.update({ where: { id: invoice.id }, data: { createdAt: at } });
    return invoice;
  };
  b2bJuly = await sell(buyer.id, july, { placeOfSupplyStateCode: '27' });
  b2cJuly = await sell(ctx.walkIn.id, july);
  b2bAugust = await sell(buyer.id, august, { placeOfSupplyStateCode: '27' });
  b2bSeptember = await sell(buyer.id, september, { placeOfSupplyStateCode: '27' });
  julyNote = await t.ok('POST', `/sales/${b2bJuly.id}/return`, ctx.token, { refundMode: 'WALLET', reason: 'Damaged', lines: [{ saleLineId: b2bJuly.lines[0].id, qty: 1 }] });
  await t.db.returnInvoice.update({ where: { id: julyNote.id }, data: { createdAt: new Date('2026-07-20T06:30:00Z') } });
});
afterAll(async () => {
  await t.ok('PATCH', '/business/settings', admin, { gstFilingFrequency: 'MONTHLY' });
  await t.close();
});

const iff = (month: string) => t.call('GET', `/gst/iff?gstin=${SELLER}&month=${month}`, admin);
const quarter = () => t.ok('GET', `/gst/gstr1?gstin=${SELLER}&from=2026-07&to=2026-09`, admin);

describe('IFF', () => {
  it('is for quarterly filers, for a quarter’s first two months', async () => {
    await t.ok('PATCH', '/business/settings', admin, { gstFilingFrequency: 'MONTHLY' });
    expect((await iff('2026-07')).body.message).toMatch(/quarterly filers/);
    const settings = await t.ok('PATCH', '/business/settings', admin, { gstFilingFrequency: 'QUARTERLY' });
    expect(settings.gstFilingFrequency).toBe('QUARTERLY');
    const third = await iff('2026-09');
    expect(third.status).toBe(400);
    expect(third.body.message).toMatch(/first two months/);
  });

  it("holds the month's B2B invoices and their credit notes, nothing else", async () => {
    const res = await iff('2026-07');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.json).sort()).toEqual(['b2b', 'cdnr', 'fp', 'gstin', 'hash', 'version']);
    expect(res.body.json).toMatchObject({ gstin: SELLER, fp: '072026' });
    expect(res.body.summary.b2b.map((row: { inum: string }) => row.inum)).toEqual([b2bJuly.invoiceNo]);
    expect(res.body.summary.cdnr.map((row: { nt_num: string }) => row.nt_num)).toEqual([julyNote.returnNo]);
    expect(res.body.summary).toMatchObject({ invoiceValue: 2360, limit: 5_000_000, leftForQuarter: [] });
  });

  it("is left out of the quarter's GSTR-1 once marked filed", async () => {
    const before = await quarter();
    expect(before.summary.b2b).toHaveLength(3);
    expect(before.summary.cdnr).toHaveLength(1);

    expect((await t.call('POST', '/gst/filings', admin, { gstin: SELLER, from: '2026-09', to: '2026-09', returnType: 'IFF' })).status).toBe(400);
    await t.ok('POST', '/gst/filings', admin, { gstin: SELLER, from: '2026-07', to: '2026-07', returnType: 'IFF' });
    const filings = await t.ok('GET', `/gst/filings?gstin=${SELLER}`, admin);
    expect(filings.map((row: { returnType: string; period: string }) => `${row.returnType} ${row.period}`)).toEqual(['IFF 2026-07']);

    const after = await quarter();
    // August's IFF isn't marked, so its invoice stays in the quarter, with September's.
    expect(after.summary.b2b.map((row: { inum: string }) => row.inum).sort()).toHaveLength(2);
    expect(after.summary.b2b.some((row: { inum: string }) => row.inum === b2bJuly.invoiceNo)).toBe(false);
    expect(after.summary.cdnr).toEqual([]);
    expect(after.problems).toContainEqual({ severity: 'warning', message: expect.stringContaining('July 2026 went in IFF') });
    // Still counted in the HSN and document summaries; the counter sale still in B2CS.
    expect(after.summary.documents.invoices.reduce((sum: number, doc: { totnum: number }) => sum + doc.totnum, 0)).toBe(4);
    expect(after.json.b2cs).toHaveLength(1);
  });

  it("stops cancelling a B2B bill once its IFF is filed; a B2C bill waits for the quarter's GSTR-1", async () => {
    expect(await t.ok('GET', `/sales/${b2bAugust.id}/cancellation`, admin)).toMatchObject({ allowed: true, returnName: 'IFF', dueDate: '2026-09-13', confirmNotFiled: true });
    await t.ok('POST', '/gst/filings', admin, { gstin: SELLER, from: '2026-08', to: '2026-08', returnType: 'IFF' });
    const b2b = await t.ok('GET', `/sales/${b2bAugust.id}/cancellation`, admin);
    expect(b2b).toMatchObject({ allowed: false, returnName: 'IFF' });
    expect(b2b.reason).toMatch(/August 2026's IFF .* is marked filed/);
    expect((await quarter()).summary.b2b.map((row: { inum: string }) => row.inum)).toEqual([b2bSeptember.invoiceNo]);
    const b2c = await t.ok('GET', `/sales/${b2cJuly.id}/cancellation`, admin);
    expect(b2c).toMatchObject({ allowed: true, returnName: 'GSTR-1', dueDate: '2026-10-13', confirmNotFiled: true });
    const september3 = await t.ok('GET', `/sales/${b2bSeptember.id}/cancellation`, admin);
    expect(september3).toMatchObject({ allowed: true, returnName: 'GSTR-1', dueDate: '2026-10-13' });

    for (const period of ['2026-07', '2026-08']) {
      expect(await t.ok('POST', '/gst/filings/unmark', admin, { gstin: SELLER, period, returnType: 'IFF' })).toEqual({ removed: true });
    }
    expect((await quarter()).summary.b2b).toHaveLength(3);
  });
});
