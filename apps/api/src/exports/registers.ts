import { Injectable } from '@nestjs/common';
import { gstStateLabel, type RegisterKind } from '@pos/contracts';
import { InvoiceStatus, RefundMode } from '@prisma/client';
import { round2, toNumber } from '../common/numbers';
import { PrismaService } from '../prisma.service';
import { localDate, startOfLocalDay } from '../reports/zoned-dates';
import { SettingsService } from '../settings/settings.service';

type Cell = string | number | null;
type Column = { label: string; money?: boolean };

/** A register: its columns, one row per document (oldest first), and the money columns' totals. */
export type Register = { kind: RegisterKind; from: string; to: string; columns: Column[]; rows: Cell[][]; totals: Cell[] };

export const STATUS_LABEL: Record<InvoiceStatus, string> = { DRAFT: 'Unpaid', PARTIALLY_SETTLED: 'Part paid', SETTLED: 'Paid', CANCELLED: 'Cancelled' };

/** How what was left of a credit note went. */
export const SETTLED_AS: Record<RefundMode, string> = {
  CASH: 'Refund CASH',
  UPI: 'Refund UPI',
  BANK_TRANSFER: 'Refund BANK',
  WALLET: 'Advance',
  REPLACEMENT: 'For replacement'
};

/** A CSV field: quoted when it has a comma, quote or line break; a leading = + - @ is defused for spreadsheets. */
export function csvField(value: Cell | undefined) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The register as CSV, its totals as the last row, with a byte order mark so spreadsheets read it as UTF-8. */
export function registerCsv(register: Register) {
  const lines = [register.columns.map((column) => column.label), ...register.rows, register.totals];
  return '\uFEFF' + lines.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

/**
 * The four registers an accountant keeps: sales (invoices), purchases, credit notes and debit
 * notes, for the branches given and the days from..to in the business time zone. Each has the
 * tax split, the other party's GSTIN, and the document's status. Cancelled invoices are listed
 * (they used their number) but left out of the totals.
 */
@Injectable()
export class DocumentRegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService
  ) {}

  async register(kind: RegisterKind, branchIds: string[], from: string, to: string): Promise<Register> {
    const { timezone } = await this.settings.ensureBusinessSettings();
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const createdAt = { gte: startOfLocalDay(fy, fm, fd, timezone), lt: startOfLocalDay(ty, tm, td + 1, timezone) };
    const day = (date: Date) => {
      const { year, month, day: d } = localDate(date, timezone);
      return `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    };
    const place = (code: string | null, seller: string | null) => {
      const state = code ?? seller;
      return state ? gstStateLabel(state) : '';
    };
    const built = await this.build(kind, branchIds, createdAt, day, place);
    // Totals of the money columns, over the rows that count (not cancelled invoices).
    const totals: Cell[] = built.columns.map((column, index) =>
      index === 0 ? 'Total' : column.money ? round2(built.rows.reduce((sum, row, at) => sum + (built.counted[at] ? Number(row[index] ?? 0) : 0), 0)) : null
    );
    return { kind, from, to, columns: built.columns, rows: built.rows, totals };
  }

  private async build(
    kind: RegisterKind,
    branchIds: string[],
    createdAt: { gte: Date; lt: Date },
    day: (date: Date) => string,
    place: (code: string | null, seller: string | null) => string
  ): Promise<{ columns: Column[]; rows: Cell[][]; counted: boolean[] }> {
    const money = (label: string): Column => ({ label, money: true });
    if (kind === 'sales') {
      const invoices = await this.prisma.saleInvoice.findMany({
        where: { branchId: { in: branchIds }, createdAt },
        include: { branch: { select: { code: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
      });
      return {
        columns: [
          { label: 'Date' }, { label: 'Invoice no.' }, { label: 'Branch' }, { label: 'Customer' }, { label: 'Buyer GSTIN' }, { label: 'Place of supply' },
          money('Taxable value'), money('CGST'), money('SGST'), money('IGST'), money('Round off'), money('Total'), money('Paid'), money('Credited'), money('Owed'),
          { label: 'Status' }
        ],
        rows: invoices.map((invoice) => {
          const total = toNumber(invoice.grandTotal);
          const paid = toNumber(invoice.paidTotal);
          const credited = toNumber(invoice.creditedTotal);
          return [
            day(invoice.createdAt), invoice.invoiceNo, invoice.branch.code, invoice.customerName, invoice.buyerGstin, place(invoice.placeOfSupplyStateCode, invoice.sellerStateCode),
            round2(total - toNumber(invoice.taxTotal) - toNumber(invoice.roundOff)), toNumber(invoice.cgstTotal), toNumber(invoice.sgstTotal), toNumber(invoice.igstTotal),
            toNumber(invoice.roundOff), total, paid, credited,
            invoice.status === InvoiceStatus.CANCELLED ? 0 : round2(Math.max(0, total - paid - credited)),
            STATUS_LABEL[invoice.status]
          ];
        }),
        counted: invoices.map((invoice) => invoice.status !== InvoiceStatus.CANCELLED)
      };
    }
    if (kind === 'credit-notes') {
      const notes = await this.prisma.returnInvoice.findMany({
        where: { saleInvoice: { branchId: { in: branchIds } }, createdAt },
        include: { saleInvoice: { select: { invoiceNo: true, createdAt: true, customerName: true, buyerGstin: true, placeOfSupplyStateCode: true, sellerStateCode: true, branch: { select: { code: true } } } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
      });
      return {
        columns: [
          { label: 'Date' }, { label: 'Credit note no.' }, { label: 'Against invoice' }, { label: 'Invoice date' }, { label: 'Branch' }, { label: 'Customer' }, { label: 'Buyer GSTIN' },
          { label: 'Place of supply' }, money('Taxable value'), money('CGST'), money('SGST'), money('IGST'), money('Round off'), money('Total'), { label: 'Settled as' }, { label: 'Reason' }
        ],
        rows: notes.map((note) => {
          const bill = note.saleInvoice;
          const settled = [
            toNumber(note.dueAdjusted) > 0 ? `Off this bill ${toNumber(note.dueAdjusted).toFixed(2)}` : '',
            toNumber(note.otherBillsAdjusted) > 0 ? `Off other bills ${toNumber(note.otherBillsAdjusted).toFixed(2)}` : '',
            toNumber(note.refundAmount) > 0 ? `${SETTLED_AS[note.refundMode]} ${toNumber(note.refundAmount).toFixed(2)}` : ''
          ].filter(Boolean).join('; ');
          return [
            day(note.createdAt), note.returnNo, bill.invoiceNo, day(bill.createdAt), bill.branch.code, bill.customerName, bill.buyerGstin, place(bill.placeOfSupplyStateCode, bill.sellerStateCode),
            toNumber(note.taxableTotal), toNumber(note.cgstTotal), toNumber(note.sgstTotal), toNumber(note.igstTotal), toNumber(note.roundOff), toNumber(note.totalAmount), settled, note.reason
          ];
        }),
        counted: notes.map(() => true)
      };
    }
    if (kind === 'purchases') {
      const purchases = await this.prisma.purchase.findMany({
        where: { branchId: { in: branchIds }, createdAt },
        include: { branch: { select: { code: true } }, returns: { select: { totalAmount: true } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
      });
      return {
        columns: [
          { label: 'Date' }, { label: 'Purchase no.' }, { label: 'Branch' }, { label: 'Supplier' }, { label: 'Supplier GSTIN' }, { label: 'Supplier invoice no.' }, { label: 'Supplier invoice date' },
          money('Taxable value'), money('CGST'), money('SGST'), money('IGST'), money('Total'), money('Returned'), { label: 'ITC' }, { label: 'Due date' }
        ],
        rows: purchases.map((purchase) => [
          day(purchase.createdAt), purchase.purchaseNo, purchase.branch.code, purchase.supplierName, purchase.supplierGstin, purchase.supplierInvoiceNo, purchase.supplierInvoiceDate,
          toNumber(purchase.totalCost), toNumber(purchase.cgstTotal), toNumber(purchase.sgstTotal), toNumber(purchase.igstTotal), toNumber(purchase.grandTotal),
          round2(purchase.returns.reduce((sum, entry) => sum + toNumber(entry.totalAmount), 0)),
          purchase.itcEligible ? 'Claimed' : 'Not claimed', purchase.dueDate
        ]),
        counted: purchases.map(() => true)
      };
    }
    const notes = await this.prisma.purchaseReturn.findMany({
      where: { branchId: { in: branchIds }, createdAt },
      include: { branch: { select: { code: true } }, purchase: { select: { purchaseNo: true, supplierName: true, supplierGstin: true, supplierInvoiceNo: true, supplierInvoiceDate: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    return {
      columns: [
        { label: 'Date' }, { label: 'Debit note no.' }, { label: 'Against purchase' }, { label: 'Branch' }, { label: 'Supplier' }, { label: 'Supplier GSTIN' }, { label: 'Supplier invoice no.' },
        { label: 'Supplier invoice date' }, money('Taxable value'), money('CGST'), money('SGST'), money('IGST'), money('Total'), { label: 'ITC' }, { label: 'Reason' }
      ],
      rows: notes.map((note) => [
        day(note.createdAt), note.returnNo, note.purchase.purchaseNo, note.branch.code, note.purchase.supplierName, note.purchase.supplierGstin, note.purchase.supplierInvoiceNo,
        note.purchase.supplierInvoiceDate, toNumber(note.taxableTotal), toNumber(note.cgstTotal), toNumber(note.sgstTotal), toNumber(note.igstTotal), toNumber(note.totalAmount),
        note.itcReversed ? 'Reversed' : 'Not claimed', note.reason
      ]),
      counted: notes.map(() => true)
    };
  }
}
