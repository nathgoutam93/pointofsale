import { describe, expect, it } from 'vitest';
import { debitNoteSeries, documentNumber } from './gst.js';
import { a4InvoiceHtml } from './receiptA4.js';
import { debitNoteDocument } from './receiptDocuments.js';
import { presetTemplate } from './receiptTemplate.js';

const note = (overrides: Partial<Parameters<typeof debitNoteDocument>[0]> = {}) =>
  debitNoteDocument({
    branding: { storeName: 'Ravi & Sons', headerLines: ['12 MG Road, Bengaluru'], footerLines: ['Thank you!'] },
    debitNoteNo: documentNumber(debitNoteSeries('MAI'), 2026, 7),
    createdAt: '2026-12-21T06:30:00.000Z',
    buyerGstin: '29ABCDE1234F1ZW',
    supplierName: 'Ganesh Wholesale',
    supplierGstin: '29GANES1234F1Z5',
    supplierInvoiceNo: 'GW/1042',
    supplierInvoiceDate: '2026-12-02',
    purchaseNo: 'PUR-MAI-000031',
    lines: [{ name: 'Sona Masoori 25 kg', hsn: '1006', qty: 2, unit: 'BAG', taxable: 2000, taxRate: 5, cgst: 50, sgst: 50, igst: 0 }],
    reason: 'Damaged bags',
    timeZone: 'Asia/Kolkata',
    ...overrides
  });

describe('debit note', () => {
  it('is numbered in the branch series for the financial year', () => {
    expect(documentNumber(debitNoteSeries('MAI'), 2026, 7)).toBe('MAID/26/00007');
  });

  it('prints what a supplier needs on A4: both parties, their invoice, the lines with tax, the total and reason', () => {
    const doc = note();
    expect(doc).toMatchObject({ title: 'DEBIT NOTE', itemsTotal: 2000, grandTotal: 2100, taxTotals: [{ label: 'CGST', amount: 50 }, { label: 'SGST', amount: 50 }] });
    const html = a4InvoiceHtml(doc, presetTemplate('CLASSIC', 'A4').sections);
    for (const text of [
      'DEBIT NOTE',
      'Ravi &amp; Sons',
      '12 MG Road, Bengaluru',
      '<b>Our GSTIN:</b> 29ABCDE1234F1ZW',
      '<b>Debit note:</b> MAID/26/00007',
      '<b>Date:</b> 21-12-2026',
      '<b>Supplier:</b> Ganesh Wholesale',
      '<b>Supplier GSTIN:</b> 29GANES1234F1Z5',
      '<b>Against supplier invoice:</b> GW/1042',
      '<b>Invoice date:</b> 02-12-2026',
      '<b>Reason:</b> Damaged bags',
      '2 BAG',
      '1006',
      '2,000.00',
      '5%',
      '2,100.00',
      'Rupees Two Thousand One Hundred Only'
    ]) {
      expect(html).toContain(text);
    }
    // No shop footer or payment lines: it is a note to the supplier, not a bill.
    expect(html).not.toContain('Thank you!');
  });

  it('shows IGST for goods from another state, and says when the supplier invoice was not recorded', () => {
    const doc = note({ supplierInvoiceNo: null, supplierInvoiceDate: null, lines: [{ name: 'Rice', hsn: null, qty: 1, unit: null, taxable: 1000, taxRate: 5, cgst: 0, sgst: 0, igst: 50 }] });
    expect(doc.taxTotals).toEqual([{ label: 'IGST', amount: 50 }]);
    expect(doc.fields).toContainEqual({ label: 'Against supplier invoice', value: 'Not recorded' });
    expect(doc.fields).toContainEqual({ label: 'Invoice date', value: 'Not recorded' });
  });
});
