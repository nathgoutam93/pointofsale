import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { bankDetailsSchema, invoicePayTo, qrModules, upiPayUrl } from './paymentDetails.js';
import { a4InvoiceHtml } from './receiptA4.js';
import { creditTerms, saleReceiptDocument } from './receiptDocuments.js';
import { renderReceipt } from './receiptLayout.js';
import { presetTemplate } from './receiptTemplate.js';

/** Reads a QR code back the way a phone camera would: from pixels. */
function decode(text: string) {
  const modules = qrModules(text);
  const scale = 4;
  const quiet = 4;
  const size = (modules.length + quiet * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy += 1)
        for (let dx = 0; dx < scale; dx += 1) {
          const at = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
          pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
        }
    })
  );
  return jsQR(pixels, size, size)?.data ?? null;
}

const account = { accountName: 'Ravi & Sons', bankName: 'HDFC Bank', accountNo: '50100012345678', ifsc: 'hdfc0001234', branch: 'MG Road', accountType: 'CURRENT' as const, upiId: 'ravisons@okhdfc' };

describe('bank details', () => {
  it('check the IFSC, the account and the UPI ID', () => {
    expect(bankDetailsSchema.parse(account)).toMatchObject({ ifsc: 'HDFC0001234' });
    expect(bankDetailsSchema.safeParse({ ...account, ifsc: 'HDFC1234567' }).success).toBe(false);
    expect(bankDetailsSchema.safeParse({ ...account, accountNo: '12AB' }).success).toBe(false);
    expect(bankDetailsSchema.safeParse({ ...account, upiId: 'not-an-id' }).success).toBe(false);
    // A UPI ID alone is enough; half an account is not; nothing at all is not.
    expect(bankDetailsSchema.parse({ upiId: 'ravisons@okhdfc' })).toMatchObject({ accountNo: null, upiId: 'ravisons@okhdfc' });
    expect(bankDetailsSchema.safeParse({ accountNo: '50100012345678' }).success).toBe(false);
    expect(bankDetailsSchema.safeParse({}).success).toBe(false);
  });

  it("print as the business's switches say, a branch's own account replacing the business's", () => {
    const business = { name: 'Ravi & Sons', bankDetails: account, printBankDetails: true, printPaymentQr: true };
    const payTo = invoicePayTo(business)!;
    expect(payTo.fields.map((field) => `${field.label}: ${field.value}`)).toEqual([
      'Bank: HDFC Bank, MG Road',
      'A/c name: Ravi & Sons',
      'A/c no.: 50100012345678 (Current)',
      'IFSC: HDFC0001234',
      'UPI: ravisons@okhdfc'
    ]);
    expect(payTo.upiId).toBe('ravisons@okhdfc');
    expect(invoicePayTo({ ...business, printBankDetails: false })).toMatchObject({ fields: [], upiId: 'ravisons@okhdfc' });
    expect(invoicePayTo({ ...business, printBankDetails: false, printPaymentQr: false })).toBeNull();
    expect(invoicePayTo(business, { bankDetails: { upiId: 'branch2@okicici' } })).toMatchObject({ upiId: 'branch2@okicici', fields: [{ label: 'UPI', value: 'branch2@okicici', fullLine: true }] });
    // Unreadable stored details print nothing rather than something wrong.
    expect(invoicePayTo({ ...business, bankDetails: { ifsc: 'bad' } })).toBeNull();
  });
});

describe('the payment QR', () => {
  it('opens a UPI app with the payee, amount and the bill number as the note', () => {
    const url = upiPayUrl({ upiId: 'ravisons@okhdfc', payeeName: 'Ravi & Sons', amount: 1180.5, note: 'MAI/1/26/00001' });
    expect(url).toBe('upi://pay?pa=ravisons%40okhdfc&pn=Ravi%20%26%20Sons&am=1180.50&cu=INR&tn=MAI%2F1%2F26%2F00001');
    expect(decode(url)).toBe(url);
  });
});

describe('a credit bill', () => {
  const sale = (paidTotal: number, extra: Record<string, unknown> = {}) =>
    saleReceiptDocument({
      branding: { storeName: 'Ravi & Sons', headerLines: [], footerLines: [] },
      invoiceNo: 'MAI/1/26/00001',
      createdAt: '2026-12-21T06:00:00.000Z',
      cashier: 'asha',
      customer: 'Mehta Stores',
      gst: { documentType: 'TAX_INVOICE', sellerGstin: '29ABCDE1234F1Z5', sellerStateCode: '29', placeOfSupplyStateCode: '29', cgstTotal: 0, sgstTotal: 0, igstTotal: 0 },
      items: [],
      orderDiscount: 0,
      grandTotal: 1180,
      payments: paidTotal ? [{ mode: 'CASH', amount: paidTotal }] : [],
      paidTotal,
      dueDate: '2027-01-20T06:00:00.000Z',
      payTo: invoicePayTo({ name: 'Ravi & Sons', bankDetails: account, printBankDetails: true, printPaymentQr: true }),
      timeZone: 'Asia/Kolkata',
      ...extra
    });

  it('prints its terms, the account, and a QR for what is owed, above a labelled barcode', () => {
    expect(creditTerms('2026-12-21T06:00:00.000Z', '2027-01-20T06:00:00.000Z', 'Asia/Kolkata')).toBe('Credit terms: 30 days · Due: 20-01-2027');
    const doc = sale(180);
    expect(doc.terms).toBe('Credit terms: 30 days · Due: 20-01-2027');
    expect(doc.payTo?.qr).toContain('am=1000.00');

    // The detailed layout prints the bill number's barcode.
    const slip = renderReceipt(doc, presetTemplate('DETAILED', '80MM'));
    const text = slip.lines.map((line) => line.text.trim());
    const qrAt = slip.lines.findIndex((line) => line.qr);
    expect(text.indexOf('Credit terms: 30 days · Due: 20-01-2027')).toBeGreaterThan(-1);
    expect(text).toContain('IFSC: HDFC0001234');
    expect(slip.lines[qrAt]).toMatchObject({ qr: doc.payTo!.qr, text: expect.stringContaining('Scan to pay') });
    expect(text.indexOf('Invoice no. (for returns)')).toBeGreaterThan(qrAt);
    expect(slip.lines.at(-1)?.barcode).toBe('MAI/1/26/00001');

    const page = a4InvoiceHtml(doc, presetTemplate('CLASSIC', 'A4').sections);
    expect(page).toContain('Credit terms: 30 days · Due: 20-01-2027');
    expect(page).toContain('Scan to pay');
    expect(page).toContain('HDFC0001234');
    expect(page).toContain('<svg class="a4-qr-code"');
  });

  it('once paid: the account still prints, but no terms and no QR', () => {
    const doc = sale(1180);
    expect(doc.terms).toBeNull();
    expect(doc.payTo).toMatchObject({ qr: null });
    expect(doc.payTo?.fields).toHaveLength(5);
    const slip = renderReceipt(doc, presetTemplate('DETAILED', '80MM'));
    expect(slip.lines.some((line) => line.qr)).toBe(false);
    expect(slip.lines.map((line) => line.text.trim())).not.toContain('Invoice no. (for returns)');
  });
});
