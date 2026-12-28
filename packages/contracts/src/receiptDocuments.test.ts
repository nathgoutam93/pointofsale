import { describe, expect, it } from 'vitest';
import { COMPOSITION_DECLARATION, formatReceiptDate, formatReceiptTime, gstMetadata, gstDocumentTitle, gstTaxAmounts, gstFooterLines, invoiceDue, invoiceGstOf, invoiceReceiptItems, printedBuyerName, returnReceiptDocument, saleReceiptDocument, splitReturn } from './receiptDocuments.js';
import { renderReceipt } from './receiptLayout.js';
import { presetTemplate } from './receiptTemplate.js';

describe('receipt dates', () => {
  it('are written in the business time zone when given one', () => {
    // 20:00 UTC is 01:30 the next day in India.
    expect(formatReceiptDate('2026-10-03T20:00:00.000Z', 'Asia/Kolkata')).toBe('04-10-2026');
    expect(formatReceiptTime('2026-10-03T20:00:00.000Z', 'Asia/Kolkata')).toBe('01:30 AM');
    expect(formatReceiptDate('2026-10-03T20:00:00.000Z', 'UTC')).toBe('03-10-2026');
  });
});

describe('invoiceReceiptItems', () => {
  const discounts = [
    { id: 'item-off', scope: 'ITEM' },
    { id: 'order-off', scope: 'ORDER' }
  ];

  it('splits item and order discounts, and takes the rate out of a tax-inclusive price', () => {
    const [line] = invoiceReceiptItems(
      [
        {
          itemId: 'rice',
          itemName: 'Basmati Rice',
          qty: 2,
          rate: 525,
          taxRate: 5,
          taxMode: 'INCLUSIVE',
          discountAmount: 30,
          taxableAmount: 971.43,
          taxAmount: 48.57,
          netAmount: 1020,
          hsnCode: '1006',
          discountAllocations: [
            { discountId: 'item-off', amount: 20 },
            { discountId: 'order-off', amount: 10 }
          ]
        }
      ],
      discounts,
      () => 'BAG'
    );
    expect(line).toMatchObject({ name: 'Basmati Rice', hsn: '1006', qty: 2, qtyLabel: '2 BAG', taxRate: 5, discount: 20, total: 1030 });
    expect(line.amount).toBeCloseTo(1000, 2);
    expect(line.rate).toBeCloseTo(500, 2);
  });

  it('counts sale units on the line, not the base unit', () => {
    const [line] = invoiceReceiptItems(
      [
        {
          itemId: 'soap',
          itemName: 'Soap',
          qty: 12,
          rate: 100,
          taxRate: 0,
          saleUom: 'BOX',
          saleUomQty: 1,
          discountAmount: 0,
          taxableAmount: 100,
          taxAmount: 0,
          netAmount: 100
        }
      ],
      discounts,
      () => 'PCS'
    );
    expect(line).toMatchObject({ qty: 1, qtyLabel: '1 BOX', rate: 100, total: 100 });
  });
});

describe('returns on a bill not paid in full', () => {
  it('owe the total less payments and returns taken off it', () => {
    expect(invoiceDue({ grandTotal: '300.00', paidTotal: '150.00', creditedTotal: '100.00' })).toBe(50);
    expect(invoiceDue({ grandTotal: 300, paidTotal: 300 })).toBe(0);
    expect(invoiceDue({ grandTotal: 100, paidTotal: 120 })).toBe(0);
  });

  it('come off what is owed first; only the rest is refunded', () => {
    expect(splitReturn(100, 300)).toEqual({ dueAdjusted: 100, refundAmount: 0 });
    expect(splitReturn(200, 150)).toEqual({ dueAdjusted: 150, refundAmount: 50 });
    expect(splitReturn(66.67, 0)).toEqual({ dueAdjusted: 0, refundAmount: 66.67 });
  });

  it('print as a credit note: against which invoice, for whom, and no refund lines', () => {
    const base = {
      branding: { storeName: 'Shop', headerLines: [], footerLines: [] },
      returnNo: 'CN1',
      invoiceNo: 'B1',
      invoiceDate: '2026-09-28T10:00:00.000Z',
      createdAt: '2026-10-03T10:00:00.000Z',
      customer: 'Asha Traders',
      gst: {
        documentType: 'TAX_INVOICE' as const,
        sellerGstin: '29ABCDE1234F1Z5',
        sellerStateCode: '29',
        placeOfSupplyStateCode: '29',
        buyer: { name: 'Asha Traders', gstin: '29AAACA1234A1Z5', address: '1 MG Road' },
        cgstTotal: 9,
        sgstTotal: 9,
        igstTotal: 0
      },
      items: [],
      totalAmount: 118,
      reason: 'Damaged'
    };
    const doc = returnReceiptDocument(base);
    expect(doc).toMatchObject({ title: 'CREDIT NOTE', grandTotalLabel: 'TOTAL', grandTotal: 118, payments: [], due: null });
    expect(doc.fields.map((field) => [field.label, field.value])).toEqual([
      ['Credit note', 'CN1'],
      ['Date', expect.any(String)],
      ['Time', expect.any(String)],
      ['Against invoice', 'B1'],
      ['Invoice date', expect.any(String)],
      ['Customer', 'Asha Traders'],
      ['Reason', 'Damaged']
    ]);
    expect(doc.legalFields.map((field) => field.label)).toEqual(['GSTIN', 'Buyer', 'Buyer GSTIN', 'Address']);
    expect(doc.taxTotals).toEqual([{ label: 'incl. CGST', amount: 9 }, { label: 'incl. SGST', amount: 9 }]);
    // In the business's time zone when given one: 20:00 UTC is 01:30 the next day in India.
    const late = returnReceiptDocument({ ...base, createdAt: '2026-10-03T20:00:00.000Z', timeZone: 'Asia/Kolkata' });
    expect(late.fields.filter((field) => field.label === 'Date' || field.label === 'Time').map((field) => field.value)).toEqual(['04-10-2026', '01:30 AM']);
    // A composition dealer's note carries no tax, and their declaration.
    const composition = returnReceiptDocument({ ...base, gst: { ...base.gst, documentType: 'BILL_OF_SUPPLY', buyer: null } });
    expect(composition.taxTotals).toEqual([]);
    expect(composition.legalFooter).toEqual([COMPOSITION_DECLARATION]);
  });
});

describe('a tax invoice to a registered buyer', () => {
  it("carries the buyer's name, GSTIN, address and reference; others carry only the seller's GSTIN", () => {
    const base = { documentType: 'TAX_INVOICE' as const, sellerGstin: '29ABCDE1234F1ZW', sellerStateCode: '29', placeOfSupplyStateCode: '29', customerName: 'Rao Traders' };
    expect(gstMetadata(invoiceGstOf({ ...base, buyerGstin: '27AAACR5055K1Z5', buyerAddress: '12 MG Road\nPune 411001', reference: 'PO-7781' }))).toEqual([
      { label: 'GSTIN', value: '29ABCDE1234F1ZW' },
      { label: 'Buyer', value: 'Rao Traders', fullLine: true },
      { label: 'Buyer GSTIN', value: '27AAACR5055K1Z5' },
      { label: 'Address', value: '12 MG Road, Pune 411001', fullLine: true },
      { label: 'Ref', value: 'PO-7781', fullLine: true }
    ]);
    expect(gstMetadata(invoiceGstOf(base))).toEqual([{ label: 'GSTIN', value: '29ABCDE1234F1ZW' }]);
  });
});

describe('saleReceiptDocument', () => {
  it('prints the cash handed over and the change', () => {
    const doc = saleReceiptDocument({
      branding: { storeName: 'Shop', headerLines: [], footerLines: [] } as never,
      invoiceNo: 'MAI/1/26/00001',
      createdAt: '2026-10-03T10:00:00.000Z',
      cashier: 'asha',
      customer: 'Walk In Customer',
      gst: { documentType: 'TAX_INVOICE', sellerGstin: null, sellerStateCode: null, placeOfSupplyStateCode: null, cgstTotal: 0, sgstTotal: 0, igstTotal: 0 },
      items: [],
      orderDiscount: 0,
      grandTotal: 487,
      payments: [
        { mode: 'UPI', amount: 100 },
        { mode: 'CASH', amount: 387, tendered: 500 }
      ],
      paidTotal: 487
    });
    expect(doc.payments).toEqual([
      { label: 'Paid by UPI', amount: 100 },
      { label: 'Paid by CASH', amount: 387 },
      { label: 'Cash tendered', amount: 500 },
      { label: 'Change', amount: 113 }
    ]);
  });
});

describe('rounded return receipt', () => {
  it('shows invoice rounding separately from goods and GST', () => {
    const doc = returnReceiptDocument({
      branding: { storeName: 'Shop', headerLines: [], footerLines: [] },
      returnNo: 'R1', invoiceNo: 'I1', invoiceDate: '2026-10-01T10:00:00.000Z', createdAt: '2026-10-03T10:00:00.000Z',
      customer: 'Customer', items: [], totalAmount: 100, roundOff: -0.4,
      gst: { documentType: 'TAX_INVOICE', sellerGstin: null, sellerStateCode: '29', placeOfSupplyStateCode: '29', cgstTotal: 7.65, sgstTotal: 7.66, igstTotal: 0 }
    });
    expect(doc.itemsTotal).toBe(100.4);
    expect(doc.roundOff).toBe(-0.4);
    expect(doc.grandTotal).toBe(100);
    expect(doc.payments).toEqual([]);
    expect(doc.taxTotals).toEqual([{ label: 'incl. CGST', amount: 7.65 }, { label: 'incl. SGST', amount: 7.66 }]);
  });
});

describe('ordinary invoices', () => {
  it('prints an ordinary title and omits GST amounts, seller GSTIN and composition declaration', () => {
    const gst = { documentType: 'INVOICE' as const, sellerGstin: null, sellerStateCode: '29', placeOfSupplyStateCode: '29', cgstTotal: 0, sgstTotal: 0, igstTotal: 0 };
    expect(gstDocumentTitle(gst)).toBe('INVOICE');
    expect(gstTaxAmounts(gst)).toEqual([]);
    expect(gstMetadata(gst)).toEqual([]);
    expect(gstFooterLines(gst)).toEqual([]);
  });
});

describe('an unregistered buyer on the printed bill', () => {
  const gst = { documentType: 'TAX_INVOICE' as const, sellerGstin: '29ABCDE1234F1Z5', sellerStateCode: '29', placeOfSupplyStateCode: '29', cgstTotal: 0, sgstTotal: 0, igstTotal: 0 };
  const sale = (customer: string, extra: Partial<typeof gst> & { recipientAddress?: string } = {}) =>
    saleReceiptDocument({
      branding: { storeName: 'Shop', headerLines: [], footerLines: [] },
      invoiceNo: 'B1', createdAt: '2026-10-03T10:00:00.000Z', cashier: 'asha', customer,
      gst: { ...gst, ...extra }, items: [], orderDiscount: 0, grandTotal: 100, payments: [], paidTotal: 100
    });
  const shown = (doc: ReturnType<typeof sale>) => [...doc.fields, ...doc.legalFields].filter((f) => f.label === 'Customer' || f.label === 'Buyer').map((f) => [f.label, f.value, !!f.a4Only]);

  it('prints a typed name, else "Unregistered (B2C)" on A4 only, never "Walk-in"', () => {
    expect(printedBuyerName('Walk In Customer')).toBe('');
    expect(printedBuyerName('walk-in')).toBe('');
    expect(printedBuyerName('Unregistered buyer')).toBe('');
    expect(printedBuyerName(' Ramesh ')).toBe('Ramesh');
    expect(shown(sale('Ramesh'))).toEqual([['Customer', 'Ramesh', false]]);
    expect(shown(sale('Walk In Customer'))).toEqual([['Buyer', 'Unregistered (B2C)', true]]);
    // Not on a bill that isn't a tax invoice.
    expect(shown(sale('Unregistered buyer', { documentType: 'BILL_OF_SUPPLY' } as never))).toEqual([]);
    // The slip leaves the A4-only line out.
    const slip = renderReceipt(sale('Walk In Customer'), presetTemplate('CLASSIC', '80MM'));
    expect(slip.lines.join('\n')).not.toMatch(/Walk|Unregistered|Customer/);
  });

  it("prints the address and state recorded for a sale of ₹50,000 or more (Rule 46)", () => {
    expect(sale('Ramesh', { recipientAddress: '4 Park St\nBengaluru' }).legalFields).toEqual([
      { label: 'GSTIN', value: '29ABCDE1234F1Z5' },
      { label: 'Address', value: '4 Park St, Bengaluru', fullLine: true },
      { label: 'State', value: '29 - Karnataka', fullLine: true }
    ]);
  });
});
