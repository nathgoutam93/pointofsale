import { round2 } from './pricing.js';
import { gstStateLabel, type GstDocumentType } from './gst.js';
import { upiPayUrl, type InvoicePayTo } from './paymentDetails.js';
import type { ReceiptDocument, ReceiptDocumentItem, ReceiptField } from './receiptLayout.js';

// What a printed or emailed sale or refund says, built the same way on screen and on the
// server (emailed receipts). How it is laid out is renderReceipt in receiptLayout.ts.

/** 03-10-2026, in `timeZone` (default: this device's). */
export function formatReceiptDate(iso: string, timeZone?: string) {
  const parts = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('day')}-${part('month')}-${part('year')}`;
}

/** 07:45 PM, in `timeZone` (default: this device's). */
export function formatReceiptTime(iso: string, timeZone?: string) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone });
}

/** The GST facts a printed sale needs, all as recorded on the invoice when it was made. */
export type InvoiceGst = {
  documentType: GstDocumentType;
  sellerGstin: string | null;
  sellerStateCode: string | null;
  placeOfSupplyStateCode: string | null;
  /** A registered buyer: their name, GSTIN and billing address, as at the sale. */
  buyer?: { name: string; gstin: string; address: string | null } | null;
  /** The buyer's order or reference number. */
  reference?: string | null;
  /** An unregistered buyer's address, recorded on a sale of ₹50,000 or more (Rule 46). */
  recipientAddress?: string | null;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
};

/** The minimum on a tax invoice above which an unregistered buyer's name, address and state are recorded (Rule 46). */
export const UNREGISTERED_DETAILS_FROM = 50000;

/** The name of each branch's stand-in customer for buyers who aren't on file. */
export const UNREGISTERED_BUYER_NAME = 'Unregistered buyer';

/** What an unnamed unregistered buyer is called on an A4 tax invoice. */
export const UNREGISTERED_BUYER_LABEL = 'Unregistered (B2C)';

/**
 * The name to print for a buyer: what was typed, or nothing for the counter's stand-in customer
 * (stored as "Unregistered buyer", "Walk In Customer" on older bills). Never "Walk-in".
 */
export function printedBuyerName(name: string | null | undefined) {
  const trimmed = (name ?? '').trim();
  return /^(walk[\s-]*in(\s+customer)?|unregistered\s+buyer)$/i.test(trimmed) ? '' : trimmed;
}

/**
 * The customer lines of a printed sale or credit note: the typed name; on a tax invoice to an
 * unregistered buyer with none, "Buyer: Unregistered (B2C)" on A4 only (the thermal slip prints no line).
 */
function customerFields(customer: string, gst: InvoiceGst): ReceiptField[] {
  const name = printedBuyerName(customer);
  if (name) return [{ key: 'customer', label: 'Customer', value: name }];
  if (gst.documentType === 'TAX_INVOICE' && !gst.buyer) return [{ key: 'customer', label: 'Buyer', value: UNREGISTERED_BUYER_LABEL, a4Only: true }];
  return [];
}

/** The wording a composition taxpayer must print on every bill of supply. */
export const COMPOSITION_DECLARATION = 'Composition taxable person, not eligible to collect tax on supplies';

export function gstDocumentTitle(gst: Pick<InvoiceGst, 'documentType'>) {
  return gst.documentType === 'INVOICE' ? 'INVOICE' : gst.documentType === 'BILL_OF_SUPPLY' ? 'BILL OF SUPPLY' : 'TAX INVOICE';
}

/**
 * GSTIN, the place of supply when the goods went to another state, and for a registered buyer
 * their name, GSTIN and address (a tax invoice to a registered person must carry them).
 */
export function gstMetadata(gst: InvoiceGst): ReceiptField[] {
  const interState =
    !!gst.placeOfSupplyStateCode && !!gst.sellerStateCode && gst.placeOfSupplyStateCode !== gst.sellerStateCode;
  return [
    ...(gst.documentType === 'INVOICE' ? [] : [{ label: 'GSTIN', value: gst.sellerGstin ?? '' }]),
    ...(interState
      ? [{ label: 'Place of Supply', value: gstStateLabel(gst.placeOfSupplyStateCode!), fullLine: true }]
      : []),
    ...(gst.buyer
      ? [
          { label: 'Buyer', value: gst.buyer.name, fullLine: true },
          { label: 'Buyer GSTIN', value: gst.buyer.gstin },
          ...(gst.buyer.address ? [{ label: 'Address', value: gst.buyer.address.replace(/\s*\n\s*/g, ', '), fullLine: true }] : []),
        ]
      : []),
    // An unregistered buyer's address and state on a sale of ₹50,000 or more (Rule 46).
    ...(!gst.buyer && gst.recipientAddress
      ? [
          { label: 'Address', value: gst.recipientAddress.replace(/\s*\n\s*/g, ', '), fullLine: true },
          ...(!interState && gst.placeOfSupplyStateCode ? [{ label: 'State', value: gstStateLabel(gst.placeOfSupplyStateCode), fullLine: true }] : []),
        ]
      : []),
    ...(gst.reference ? [{ label: 'Ref', value: gst.reference, fullLine: true }] : []),
  ];
}

/** The tax included in the total, by kind (CGST and SGST, or IGST). A bill of supply carries no tax. */
export function gstTaxAmounts(gst: InvoiceGst): Array<{ label: string; amount: number }> {
  if (gst.documentType !== 'TAX_INVOICE') return [];
  if (gst.igstTotal > 0) return [{ label: 'incl. IGST', amount: gst.igstTotal }];
  if (gst.cgstTotal > 0 || gst.sgstTotal > 0) {
    return [
      { label: 'incl. CGST', amount: gst.cgstTotal },
      { label: 'incl. SGST', amount: gst.sgstTotal },
    ];
  }
  return [];
}

/** Lines printed after the store's footer: the composition declaration on a bill of supply. */
export function gstFooterLines(gst: InvoiceGst): string[] {
  return gst.documentType === 'BILL_OF_SUPPLY' ? [COMPOSITION_DECLARATION] : [];
}

/** The GST facts from an invoice as the API returns it (money as numbers or strings). */
export function invoiceGstOf(invoice: {
  documentType?: GstDocumentType | null;
  sellerGstin?: string | null;
  sellerStateCode?: string | null;
  placeOfSupplyStateCode?: string | null;
  customerName?: string | null;
  buyerGstin?: string | null;
  buyerAddress?: string | null;
  reference?: string | null;
  cgstTotal?: number | string | null;
  sgstTotal?: number | string | null;
  igstTotal?: number | string | null;
}): InvoiceGst {
  return {
    documentType: invoice.documentType ?? 'TAX_INVOICE',
    sellerGstin: invoice.sellerGstin ?? null,
    sellerStateCode: invoice.sellerStateCode ?? null,
    placeOfSupplyStateCode: invoice.placeOfSupplyStateCode ?? null,
    buyer: invoice.buyerGstin
      ? { name: invoice.customerName ?? '', gstin: invoice.buyerGstin, address: invoice.buyerAddress ?? null }
      : null,
    reference: invoice.reference ?? null,
    recipientAddress: invoice.buyerGstin ? null : invoice.buyerAddress ?? null,
    cgstTotal: Number(invoice.cgstTotal ?? 0),
    sgstTotal: Number(invoice.sgstTotal ?? 0),
    igstTotal: Number(invoice.igstTotal ?? 0),
  };
}

const nonEmpty = (lines: string[]) => lines.map((line) => line.trim()).filter(Boolean);

/** Header or footer text as entered in settings: one printed line per line. */
export const settingLines = (text: string | null | undefined) => nonEmpty((text ?? '').split('\n'));

/** What the store prints at the top and bottom of its receipts. */
export type ReceiptBranding = {
  storeName: string;
  headerLines: string[];
  footerLines: string[];
};

/** "Credit terms: 30 days · Due: 20-01-2027", the days counted on the business's calendar. */
export function creditTerms(createdAt: string, dueDate: string, timeZone?: string) {
  const dayNumber = (iso: string) => {
    const [day, month, year] = formatReceiptDate(iso, timeZone).split('-').map(Number);
    return Date.UTC(year, month - 1, day) / 86_400_000;
  };
  const days = Math.max(0, Math.round(dayNumber(dueDate) - dayNumber(createdAt)));
  return `Credit terms: ${days} ${days === 1 ? 'day' : 'days'} · Due: ${formatReceiptDate(dueDate, timeZone)}`;
}

/** A sale: its invoice, payments so far and, when one was just taken, the payment's receipt. */
export function saleReceiptDocument(sale: {
  branding: ReceiptBranding;
  invoiceNo: string;
  receiptNo?: string | null;
  createdAt: string;
  cashier: string;
  customer: string;
  gst: InvoiceGst;
  items: ReceiptDocumentItem[];
  orderDiscount: number;
  grandTotal: number;
  /** What the total was rounded by (part of grandTotal). */
  roundOff?: number;
  /** `tendered`: cash handed over when more than the amount (the rest was change). */
  payments: Array<{ mode: string; amount: number; tendered?: number | null }>;
  paidTotal: number;
  /** Taken off the amount due by returns made before the bill was paid. */
  creditedTotal?: number;
  /** When what is owed falls due (a credit bill to a customer with payment terms). */
  dueDate?: string | null;
  /** How to pay: see invoicePayTo. */
  payTo?: InvoicePayTo | null;
  /** For the date and time; default: this device's. */
  timeZone?: string;
}): ReceiptDocument {
  const credited = sale.creditedTotal ?? 0;
  const due = invoiceDue({ grandTotal: sale.grandTotal, paidTotal: sale.paidTotal, creditedTotal: credited });
  const fields: ReceiptField[] = [
    { label: 'Invoice', value: sale.invoiceNo },
    { label: 'Receipt', value: sale.receiptNo ?? '' },
    { label: 'Date', value: formatReceiptDate(sale.createdAt, sale.timeZone) },
    { label: 'Time', value: formatReceiptTime(sale.createdAt, sale.timeZone) },
    { key: 'cashier', label: 'Cashier', value: sale.cashier },
    ...customerFields(sale.customer, sale.gst),
  ];
  return {
    title: gstDocumentTitle(sale.gst),
    storeName: sale.branding.storeName,
    headerLines: sale.branding.headerLines,
    footerLines: sale.branding.footerLines,
    // From the invoice, not the current settings: the GSTIN it was made under.
    legalFields: gstMetadata(sale.gst),
    fields,
    barcodeValue: sale.invoiceNo,
    items: sale.items,
    itemsTotal: round2(sale.grandTotal - (sale.roundOff ?? 0) + sale.orderDiscount),
    orderDiscount: sale.orderDiscount,
    roundOff: sale.roundOff ?? 0,
    taxTotals: gstTaxAmounts(sale.gst),
    grandTotalLabel: 'TOTAL',
    grandTotal: sale.grandTotal,
    payments: [
      ...sale.payments.flatMap((payment) => [
        { label: payment.mode === 'CREDIT_NOTE' ? 'Paid by credit note' : `Paid by ${payment.mode}`, amount: payment.amount },
        // Cash handed over and the change given back.
        ...(payment.tendered && payment.tendered > payment.amount
          ? [
              { label: 'Cash tendered', amount: payment.tendered },
              { label: 'Change', amount: round2(payment.tendered - payment.amount) },
            ]
          : []),
      ]),
      ...(credited > 0 ? [{ label: 'Less returns', amount: credited }] : []),
    ],
    due,
    legalFooter: gstFooterLines(sale.gst),
    terms: due > 0 && sale.dueDate ? creditTerms(sale.createdAt, sale.dueDate, sale.timeZone) : null,
    payTo: sale.payTo
      ? {
          fields: sale.payTo.fields,
          // A QR for what is still owed; none on a bill already paid.
          qr: sale.payTo.upiId && due > 0 ? upiPayUrl({ upiId: sale.payTo.upiId, payeeName: sale.payTo.payeeName, amount: due, note: sale.invoiceNo }) : null,
        }
      : null,
  };
}

const COMMON_GST_RATES = [0, 0.25, 1.5, 3, 5, 6, 12, 18, 28, 40];

/** A return line's GST rate from its amounts (the line keeps the tax, not the rate). */
export function rateFromAmounts(taxable: number, tax: number) {
  if (taxable <= 0 || tax <= 0) return 0;
  const rate = (tax / taxable) * 100;
  const nearest = COMMON_GST_RATES.reduce((best, known) => (Math.abs(known - rate) < Math.abs(best - rate) ? known : best));
  return Math.abs(nearest - rate) < 0.5 ? nearest : round2(rate);
}

/** What is still owed on a bill: its total less payments and returns taken off it. */
export function invoiceDue(invoice: { grandTotal: number | string; paidTotal: number | string; creditedTotal?: number | string | null }) {
  const due = Number(invoice.grandTotal) - Number(invoice.paidTotal) - Number(invoice.creditedTotal ?? 0);
  return Math.max(0, round2(due));
}

/**
 * How much of a return comes off what is still owed on the bill, and how much is handed back:
 * a bill not yet paid in full is first brought down, and only the rest is refunded.
 */
export function splitReturn(amount: number, due: number) {
  const dueAdjusted = round2(Math.min(amount, Math.max(0, due)));
  return { dueAdjusted, refundAmount: round2(amount - dueAdjusted) };
}

/**
 * A credit note (goods returned against a bill), as Rule 53(1A) wants it: the seller's GSTIN,
 * the note's number and date, the original invoice's number and date, the buyer's name, GSTIN and
 * address when registered, and the value, rate and tax of each line. How the value was settled
 * (off dues, refunded, kept as an advance) is the shop's business, not the note's: it is not printed.
 */
export function returnReceiptDocument(note: {
  branding: ReceiptBranding;
  returnNo: string;
  invoiceNo: string;
  /** When the original invoice was made. */
  invoiceDate: string;
  createdAt: string;
  customer: string;
  /** The original invoice's GST facts, with this note's tax amounts. */
  gst: InvoiceGst;
  items: ReceiptDocumentItem[];
  totalAmount: number;
  roundOff?: number;
  reason?: string | null;
  /** For the date and time; default: this device's. */
  timeZone?: string;
}): ReceiptDocument {
  return {
    title: 'CREDIT NOTE',
    storeName: note.branding.storeName,
    headerLines: note.branding.headerLines,
    footerLines: note.branding.footerLines,
    legalFields: gstMetadata(note.gst),
    fields: [
      { label: 'Credit note', value: note.returnNo },
      { label: 'Date', value: formatReceiptDate(note.createdAt, note.timeZone) },
      { label: 'Time', value: formatReceiptTime(note.createdAt, note.timeZone) },
      { label: 'Against invoice', value: note.invoiceNo },
      { label: 'Invoice date', value: formatReceiptDate(note.invoiceDate, note.timeZone) },
      ...customerFields(note.customer, note.gst),
      ...(note.reason ? [{ label: 'Reason', value: note.reason, fullLine: true }] : []),
    ],
    barcodeValue: null,
    items: note.items,
    itemsTotal: note.roundOff ? round2(note.totalAmount - note.roundOff) : null,
    orderDiscount: 0,
    roundOff: note.roundOff ?? 0,
    taxTotals: gstTaxAmounts(note.gst),
    grandTotalLabel: 'TOTAL',
    grandTotal: note.totalAmount,
    payments: [],
    due: null,
    legalFooter: gstFooterLines(note.gst),
  };
}

/** A calendar date (YYYY-MM-DD) as receipts print it: 20-01-2027. */
const printedCalendarDate = (date: string) => date.slice(0, 10).split('-').reverse().join('-');

/** A line of a debit note: what went back, at the purchase's cost and GST. */
export type DebitNoteLine = {
  name: string;
  hsn: string | null;
  qty: number;
  unit: string | null;
  /** Before tax. */
  taxable: number;
  taxRate: number;
  cgst: number;
  sgst: number;
  igst: number;
};

/**
 * A debit note for goods sent back to a supplier, always an A4 page: our name, address and
 * GSTIN (the branding and `buyerGstin`); the supplier's name and GSTIN; its number and date; the
 * supplier's invoice it is against; the lines with quantity, taxable value, rate and tax; the
 * total and the reason. Amounts are before tax, with the GST added (as the supplier charged it).
 */
export function debitNoteDocument(note: {
  branding: ReceiptBranding;
  debitNoteNo: string;
  createdAt: string;
  /** Our GSTIN on the purchase. */
  buyerGstin: string | null;
  supplierName: string;
  supplierGstin: string | null;
  supplierInvoiceNo: string | null;
  /** YYYY-MM-DD. */
  supplierInvoiceDate: string | null;
  purchaseNo: string;
  lines: DebitNoteLine[];
  reason: string;
  timeZone?: string;
}): ReceiptDocument {
  const items: ReceiptDocumentItem[] = note.lines.map((line) => {
    const tax = round2(line.cgst + line.sgst + line.igst);
    const qtyLabel = Number.isInteger(line.qty) ? line.qty.toFixed(0) : line.qty.toFixed(3);
    return {
      name: line.name,
      hsn: line.hsn,
      qty: line.qty,
      qtyLabel: line.unit ? `${qtyLabel} ${line.unit}` : qtyLabel,
      rate: line.qty > 0 ? line.taxable / line.qty : 0,
      amount: line.taxable,
      taxRate: line.taxRate,
      taxAmount: tax,
      discount: 0,
      total: round2(line.taxable + tax),
      taxable: line.taxable,
    };
  });
  const sum = (pick: (line: DebitNoteLine) => number) => round2(note.lines.reduce((total, line) => total + pick(line), 0));
  const taxable = sum((line) => line.taxable);
  const cgst = sum((line) => line.cgst);
  const sgst = sum((line) => line.sgst);
  const igst = sum((line) => line.igst);
  return {
    title: 'DEBIT NOTE',
    storeName: note.branding.storeName,
    headerLines: note.branding.headerLines,
    footerLines: [],
    legalFields: [],
    // In pairs on the page: number and date, the supplier and their GSTIN, their invoice and its
    // date, our purchase and our GSTIN. "Our GSTIN", so it isn't taken for the supplier's.
    fields: [
      { label: 'Debit note', value: note.debitNoteNo },
      { label: 'Date', value: formatReceiptDate(note.createdAt, note.timeZone) },
      { label: 'Supplier', value: note.supplierName, fullLine: true },
      { label: 'Supplier GSTIN', value: note.supplierGstin ?? 'Unregistered' },
      { label: 'Against supplier invoice', value: note.supplierInvoiceNo ?? 'Not recorded' },
      { label: 'Invoice date', value: note.supplierInvoiceDate ? printedCalendarDate(note.supplierInvoiceDate) : 'Not recorded' },
      { label: 'Our purchase', value: note.purchaseNo },
      { label: 'Our GSTIN', value: note.buyerGstin ?? '' },
      { label: 'Reason', value: note.reason, fullLine: true },
    ],
    barcodeValue: null,
    items,
    itemsTotal: taxable,
    orderDiscount: 0,
    roundOff: 0,
    taxTotals: [
      ...(cgst > 0 || sgst > 0 ? [{ label: 'CGST', amount: cgst }, { label: 'SGST', amount: sgst }] : []),
      ...(igst > 0 ? [{ label: 'IGST', amount: igst }] : []),
    ],
    grandTotalLabel: 'TOTAL',
    grandTotal: round2(taxable + cgst + sgst + igst),
    payments: [],
    due: null,
    legalFooter: [],
  };
}

/** A sale line as the API returns it (money as numbers or strings). */
type InvoiceLine = {
  itemId: string;
  itemName: string;
  qty: number;
  rate: number | string;
  taxRate: number | string;
  taxMode?: 'INCLUSIVE' | 'EXCLUSIVE' | null;
  saleUom?: string | null;
  saleUomQty?: number | string | null;
  discountAmount: number | string;
  taxableAmount: number | string;
  taxAmount: number | string;
  netAmount: number | string;
  hsnCode?: string | null;
  discountAllocations?: Array<{ discountId: string; amount: number | string }>;
  /** Items kept by batch: the batches it was sold from. */
  batches?: Array<{ batchNo: string; expiryDate: string | null; qty: number }>;
};

/** "Batch A1 exp 2027-03-31", one per batch a line was sold from. */
export function batchLabel(batches: Array<{ batchNo: string; expiryDate: string | null }> | undefined) {
  if (!batches || batches.length === 0) return null;
  return batches.map((batch) => `Batch ${batch.batchNo}${batch.expiryDate ? ` exp ${batch.expiryDate}` : ''}`).join(', ');
}

const formatQtyLabel = (qty: number) => (Number.isInteger(qty) ? qty.toFixed(0) : qty.toFixed(3));

/**
 * The items of a sale as the API returns it. `unitOf` gives an item's base unit (sale units are
 * on the line); `discounts` tells item discounts from order ones, which are shown once below.
 */
export function invoiceReceiptItems(
  lines: InvoiceLine[],
  discounts: Array<{ id: string; scope: 'ITEM' | 'ORDER' | string }>,
  unitOf: (itemId: string) => string | null | undefined = () => null
): ReceiptDocumentItem[] {
  const itemDiscountIds = new Set(discounts.filter((discount) => discount.scope === 'ITEM').map((discount) => discount.id));
  return lines.map((line) => {
    const qty = Number(line.qty);
    const pricingQty = line.saleUomQty != null ? Number(line.saleUomQty) : qty;
    const rate = Number(line.rate);
    const taxRate = Number(line.taxRate ?? 0);
    const gross = pricingQty * rate;
    const amount = line.taxMode === 'INCLUSIVE' && taxRate > 0 ? (gross * 100) / (100 + taxRate) : gross;
    const itemDiscount = (line.discountAllocations ?? []).reduce(
      (sum, allocation) => (itemDiscountIds.has(allocation.discountId) ? sum + Number(allocation.amount ?? 0) : sum),
      0
    );
    const orderDiscount = Number(line.discountAmount ?? 0) - itemDiscount;
    const unit = line.saleUom ?? unitOf(line.itemId);
    const shownQty = line.saleUom ? pricingQty : qty;
    return {
      name: line.itemName,
      hsn: line.hsnCode ?? null,
      qty: pricingQty,
      qtyLabel: unit ? `${formatQtyLabel(shownQty)} ${unit}` : formatQtyLabel(shownQty),
      rate: pricingQty > 0 ? amount / pricingQty : 0,
      amount,
      taxRate,
      taxAmount: Math.max(0, Number(line.taxAmount ?? 0)),
      discount: Math.max(0, itemDiscount),
      // Before the order discount, which is shown once under the items.
      total: Number(line.netAmount ?? 0) + orderDiscount,
      taxable: Number(line.taxableAmount ?? 0),
      batches: batchLabel(line.batches)
    };
  });
}
