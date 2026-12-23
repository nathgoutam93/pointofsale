import { randomUUID } from 'crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gstinCheckCharacter } from '@pos/contracts';
import { mailOutbox } from '../src/mail/mailer';
import { checkoutBody, line, startApp, type TestApp } from './helpers';

// Registered (B2B) buyers: their GSTIN and address on the customer, recorded on each bill, on
// the receipt, and in GSTR-1's B2B and CDNR sections.
let t: TestApp;
let admin: string;
let ctx: Awaited<ReturnType<TestApp['branchWithRegister']>>;
let phoneId: string;
let month: string;
const gstin = (prefix: string) => {
  const first14 = `${prefix}${String(Date.now()).slice(-4)}B1Z`;
  return first14 + gstinCheckCharacter(first14);
};
const SELLER = gstin('29BTOBS');
const BUYER = gstin('27BUYER');

beforeAll(async () => {
  process.env.MAIL_TRANSPORT = 'memory';
  t = await startApp();
  admin = await t.login();
  await t.db.taxpayerTypeChange.deleteMany({});
  const timeZone = (await t.ok('GET', '/business/settings', admin)).timezone;
  month = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date()).slice(0, 7);
  ctx = await t.branchWithRegister(admin);
  await t.ok('PATCH', `/branches/${ctx.branch.id}`, admin, { gstin: SELLER });
  const phone = await t.ok('POST', '/items', ctx.token, { code: `P${randomUUID().slice(0, 8)}`, name: 'Phone', uom: 'NOS', sellPrice: 1000, taxRate: 18, hsnCode: '8517' });
  phoneId = phone.id;
  await t.ok('POST', '/stock/opening', ctx.token, { branchId: ctx.branch.id, itemId: phoneId, qty: 300 });
});
afterAll(async () => {
  delete process.env.MAIL_TRANSPORT;
  await t.close();
});

describe('registered buyers', () => {
  it('keep a validated GSTIN, address and email on the customer', async () => {
    const bad = await t.call('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Typo Traders', gstin: `${BUYER.slice(0, 14)}0` });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toMatch(/check character/);
    expect((await t.call('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Mail', email: 'not-an-email' })).status).toBe(400);

    const customer = await t.ok('POST', '/customers', ctx.token, {
      branchId: ctx.branch.id,
      name: 'Rao Traders',
      gstin: BUYER.toLowerCase(),
      address: '12 MG Road\nPune 411001',
      email: 'accounts@rao.example'
    });
    expect(customer).toMatchObject({ gstin: BUYER, address: '12 MG Road\nPune 411001', email: 'accounts@rao.example' });

    // Cleared with null or an empty value.
    const cleared = await t.ok('PATCH', `/customers/${customer.id}`, ctx.token, { gstin: '', email: null });
    expect(cleared).toMatchObject({ gstin: null, email: null, address: '12 MG Road\nPune 411001' });
    await t.ok('PATCH', `/customers/${customer.id}`, ctx.token, { gstin: BUYER });
  });

  it("have their GSTIN and address recorded on the bill, printed on its receipt and in GSTR-1's B2B section", async () => {
    const customer = (await t.ok('GET', `/customers?branchId=${ctx.branch.id}`, ctx.token)).find((c: { name: string }) => c.name === 'Rao Traders');
    // Shipped to the buyer in Maharashtra: IGST, with their order number.
    const { invoice } = await t.ok(
      'POST',
      '/sales/checkout',
      ctx.token,
      checkoutBody(ctx.branch.id, customer.id, [line(phoneId, { qty: 2, rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 2360 }], {
        placeOfSupplyStateCode: '27',
        reference: 'PO-7781'
      })
    );
    expect(invoice).toMatchObject({ customerName: 'Rao Traders', buyerGstin: BUYER, buyerAddress: '12 MG Road\nPune 411001', reference: 'PO-7781' });

    // A later change to the customer doesn't change the bill.
    await t.ok('PATCH', `/customers/${customer.id}`, ctx.token, { address: 'New address' });
    expect(await t.ok('GET', `/sales/${invoice.id}`, ctx.token)).toMatchObject({ buyerAddress: '12 MG Road\nPune 411001' });

    // The emailed receipt carries the buyer's details.
    mailOutbox.length = 0;
    await t.ok('POST', `/sales/${invoice.id}/email-receipt`, ctx.token, { email: 'accounts@rao.example' });
    const text = mailOutbox.at(-1)!.text;
    expect(text).toMatch(/Buyer: Rao Traders/);
    expect(text).toContain(BUYER);
    expect(text).toMatch(/Address: 12 MG Road, Pune 411001/);
    expect(text).toMatch(/Ref: PO-7781/);

    // One phone comes back: a credit note to the registered buyer.
    await t.ok('POST', `/sales/${invoice.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Test return', lines: [{ saleLineId: invoice.lines[0].id, qty: 1 }] });

    const { json } = await t.ok('GET', `/gst/gstr1?gstin=${SELLER}&from=${month}&to=${month}`, admin);
    expect(json.b2b).toEqual([
      {
        ctin: BUYER,
        inv: [expect.objectContaining({ inum: invoice.invoiceNo, val: 2360, pos: '27', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1, itm_det: { rt: 18, txval: 2000, iamt: 360, camt: 0, samt: 0, csamt: 0 } }] })]
      }
    ]);
    expect(json.cdnr).toEqual([
      { ctin: BUYER, nt: [expect.objectContaining({ ntty: 'C', pos: '27', val: 1180, itms: [{ num: 1, itm_det: { rt: 18, txval: 1000, iamt: 180, camt: 0, samt: 0, csamt: 0 } }] })] }
    ]);
    expect(json.b2cs).toBeUndefined();
    expect(json.hsn).toEqual({ hsn_b2b: [{ num: 1, hsn_sc: '8517', desc: 'Phone', uqc: 'NOS', qty: 1, rt: 18, txval: 1000, iamt: 180, camt: 0, samt: 0, csamt: 0 }] });

    const gstr3b = await t.ok('GET', `/gst/gstr3b?gstin=${SELLER}&from=${month}&to=${month}`, admin);
    expect(gstr3b.table31.outwardTaxable).toMatchObject({ txval: 1000, iamt: 180 });
    expect(gstr3b.table32.unregistered).toEqual([]);
  });

  it("refuse the business's own GSTIN as a buyer's, on the customer and at checkout", async () => {
    const own = await t.call('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Ourselves', gstin: SELLER.toLowerCase() });
    expect(own.status).toBe(400);
    expect(JSON.stringify(own.body)).toMatch(/own GSTIN/);

    const other = await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Later Typo' });
    expect((await t.call('PATCH', `/customers/${other.id}`, ctx.token, { gstin: SELLER })).status).toBe(400);

    // A customer saved with it before the check: billing them is refused.
    await t.db.customer.update({ where: { id: other.id }, data: { gstin: SELLER } });
    const sale = await t.call('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, other.id, [line(phoneId, { rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 1180 }]));
    expect(sale.status).toBe(400);
    expect(JSON.stringify(sale.body)).toMatch(/own GSTIN/);
    await t.db.customer.update({ where: { id: other.id }, data: { gstin: null } });
  });

  it('refuse a credit note after 30 November following the invoice year (Section 34(2))', async () => {
    const customer = (await t.ok('GET', `/customers?branchId=${ctx.branch.id}`, ctx.token)).find((c: { name: string }) => c.name === 'Rao Traders');
    const sell = async () =>
      (await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customer.id, [line(phoneId, { rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 1180 }]))).invoice;

    // Billed in March 2025 (financial year 2024-25): the limit was 30 November 2025.
    const old = await sell();
    await t.db.saleInvoice.update({ where: { id: old.id }, data: { createdAt: new Date('2025-03-15T06:00:00Z') } });
    const late = await t.call('POST', `/sales/${old.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Late return', lines: [{ saleLineId: old.lines[0].id, qty: 1 }] });
    expect(late.status).toBe(400);
    expect(late.body.message).toMatch(/until 2025-11-30 \(Section 34\(2\)\)/);

    // The same bill to the walk-in counter (no GSTIN): no such limit on what the shop takes back.
    await t.db.saleInvoice.update({ where: { id: old.id }, data: { buyerGstin: null } });
    expect((await t.call('POST', `/sales/${old.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Late return', lines: [{ saleLineId: old.lines[0].id, qty: 1 }] })).status).toBe(201);

    // A bill from this financial year is fine.
    const recent = await sell();
    expect((await t.call('POST', `/sales/${recent.id}/return`, ctx.token, { refundMode: 'CASH', reason: 'Recent return', lines: [{ saleLineId: recent.lines[0].id, qty: 1 }] })).status).toBe(201);
  });

  it("record an unregistered buyer's name and address on a tax invoice of ₹50,000 or more (Rule 46)", async () => {
    const big = (customerId: string, extra: Record<string, unknown> = {}) =>
      t.call('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, customerId, [line(phoneId, { qty: 50, rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 59000 }], extra));

    const bare = await big(ctx.walkIn.id);
    expect(bare.status).toBe(400);
    expect(bare.body.message).toMatch(/unregistered buyer needs their name and address/);
    expect((await big(ctx.walkIn.id, { walkInCustomerName: 'Ramesh' })).body.message).toMatch(/needs their address$/);

    const ok = await big(ctx.walkIn.id, { walkInCustomerName: 'Ramesh', walkInCustomerAddress: '4 Park St, Bengaluru' });
    expect(ok.status).toBe(200);
    expect(ok.body.invoice).toMatchObject({ customerName: 'Ramesh', buyerGstin: null, buyerAddress: '4 Park St, Bengaluru' });

    // A customer on file without a GSTIN: their saved address, or they are refused.
    const noAddress = await t.ok('POST', '/customers', ctx.token, { branchId: ctx.branch.id, name: 'Big Buyer' });
    expect((await big(noAddress.id)).body.message).toMatch(/add it to Big Buyer in Customers/);
    await t.ok('PATCH', `/customers/${noAddress.id}`, ctx.token, { address: '9 Hill Rd' });
    expect((await big(noAddress.id)).body.invoice).toMatchObject({ buyerAddress: '9 Hill Rd' });

    // Below ₹50,000 nothing is asked, and no address is recorded.
    const small = await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(phoneId, { rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 1180 }], { walkInCustomerAddress: 'x' }));
    expect(small.invoice).toMatchObject({ buyerAddress: null });
  });

  it('a walk-in sale carries no buyer details', async () => {
    const { invoice } = await t.ok('POST', '/sales/checkout', ctx.token, checkoutBody(ctx.branch.id, ctx.walkIn.id, [line(phoneId, { rate: 1000, taxRate: 18 })], [{ mode: 'CASH', amount: 1180 }]));
    expect(invoice).toMatchObject({ buyerGstin: null, buyerAddress: null, reference: null });
  });
});
