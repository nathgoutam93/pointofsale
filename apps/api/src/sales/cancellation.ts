// Who may cancel a bill, and when. GST does not allow cancelling an invoice already reported in
// a filed GSTR-1, so admins may cancel until the bill's month is marked filed (GstFiling); after
// that, and in the other cases below, the way out is a credit note.

/** GSTR-1 for a month is due on the 11th of the next month. */
export const GSTR1_DUE_DAY = 11;
/** Quarterly (QRMP) filers: IFF on the 13th of the next month, the quarter's GSTR-1 on the 13th after the quarter. */
export const QRMP_DUE_DAY = 13;

/** Everything the rule looks at, read from the bill and the business. Dates are YYYY-MM-DD, in the business time zone. */
export type CancellationFacts = {
  invoiceNo: string;
  isAdmin: boolean;
  cancelled: boolean;
  paidTotal: number;
  /** The day the bill was made, and today. */
  madeOn: string;
  today: string;
  /** Credit notes made on this bill. */
  hasCreditNotes: boolean;
  /** Taken off it by another bill's credit note. */
  creditedTotal: number;
  /** The credit note it was paid from (payment mode CREDIT_NOTE), if any. */
  paidByCreditNote: string | null;
  /** Customer receipts (Customers → Receive payment) that paid it. */
  receiptNos: string[];
  /** BusinessSettings.cancelWithinDays. */
  cancelWithinDays: number | null;
  /** The seller's GSTIN on the bill; null when the business wasn't registered. */
  sellerGstin: string | null;
  /** Reported in a return marked filed: its month's GSTR-1 (or quarter's), or for a B2B bill of a quarterly filer, the month's IFF. */
  filed: boolean;
  /** BusinessSettings.gstFilingFrequency. */
  filingFrequency: 'MONTHLY' | 'QUARTERLY';
  /** Sold to a registered buyer (B2B): a quarterly filer reports it in IFF for the quarter's first two months. */
  b2b: boolean;
};

export type CancellationRule = {
  allowed: boolean;
  /** Why not, or null. */
  reason: string | null;
  /** Offer a credit note instead (the goods can still come back that way). */
  creditNoteInstead: boolean;
  /** The admin must confirm the month's GSTR-1 is not filed yet (it is past the 11th of the next month). */
  confirmNotFiled: boolean;
  /** YYYY-MM of the bill. */
  period: string;
  /** The return the bill is reported in, and the day it is due (YYYY-MM-DD). */
  returnName: 'GSTR-1' | 'IFF';
  dueDate: string;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "October 2026" for 2026-10. */
export function periodLabel(period: string) {
  const [year, month] = period.split('-').map(Number);
  return `${MONTHS[month - 1]} ${year}`;
}

/** Whole calendar days from one date to another (YYYY-MM-DD). */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The day a month's GSTR-1 is due (YYYY-MM-DD): the 11th of the next month. */
export function gstr1DueDate(period: string) {
  const [year, month] = period.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, GSTR1_DUE_DAY));
  return next.toISOString().slice(0, 10);
}

/**
 * The return a bill of `period` is reported in, and when it is due. Monthly filers: GSTR-1 by
 * the 11th of the next month. Quarterly (QRMP): a B2B bill of a quarter's first two months in
 * IFF by the 13th of the next month; the rest in the quarter's GSTR-1, by the 13th after it.
 */
export function reportingReturn(period: string, frequency: 'MONTHLY' | 'QUARTERLY', b2b: boolean): { returnName: 'GSTR-1' | 'IFF'; dueDate: string } {
  if (frequency === 'MONTHLY') return { returnName: 'GSTR-1', dueDate: gstr1DueDate(period) };
  const [year, month] = period.split('-').map(Number);
  const iff = b2b && month % 3 !== 0;
  const dueMonth = iff ? month : month + ((3 - (month % 3)) % 3);
  return { returnName: iff ? 'IFF' : 'GSTR-1', dueDate: new Date(Date.UTC(year, dueMonth, QRMP_DUE_DAY)).toISOString().slice(0, 10) };
}

/**
 * Whether the bill can be cancelled by this user now. Cashiers (allowed to cancel unpaid bills):
 * only an unpaid bill on the day it was made. Admins: while its month's GSTR-1 isn't marked filed
 * (confirming it isn't once its due date has passed) and within the business's day limit, if
 * set; a bill with credit notes, or paid by a credit note or a customer receipt, is refused.
 */
export function cancellationRule(facts: CancellationFacts): CancellationRule {
  const period = facts.madeOn.slice(0, 7);
  const reporting = reportingReturn(period, facts.filingFrequency, facts.b2b);
  const no = (reason: string, creditNoteInstead = true): CancellationRule => ({ allowed: false, reason, creditNoteInstead, confirmNotFiled: false, period, ...reporting });
  if (facts.cancelled) return no(`${facts.invoiceNo} is already cancelled`, false);

  if (!facts.isAdmin) {
    if (facts.paidTotal > 0) return no(`${facts.invoiceNo} has payments on it; only an admin can cancel it. Make a credit note instead.`);
    if (facts.madeOn !== facts.today) return no(`${facts.invoiceNo} was made on an earlier day, so only an admin can cancel it. Make a credit note instead.`);
    return { allowed: true, reason: null, creditNoteInstead: false, confirmNotFiled: false, period, ...reporting };
  }

  if (facts.hasCreditNotes) return no(`${facts.invoiceNo} already has credit notes, so it can't be cancelled; make a credit note for the rest instead.`);
  if (facts.paidByCreditNote) return no(`${facts.invoiceNo} was paid from credit note ${facts.paidByCreditNote}, so it can't be cancelled; make a credit note instead.`);
  if (facts.creditedTotal > 0) return no(`Part of ${facts.invoiceNo} was paid off by a credit note on another bill, so it can't be cancelled; make a credit note instead.`);
  if (facts.receiptNos.length > 0) {
    return no(`${facts.invoiceNo} was paid by receipt ${facts.receiptNos.join(', ')}. Cancel the receipt on Customers first, then the bill.`, false);
  }
  if (facts.cancelWithinDays !== null && daysBetween(facts.madeOn, facts.today) > facts.cancelWithinDays) {
    return no(`Bills can be cancelled up to ${facts.cancelWithinDays} days after they are made (Settings); make a credit note for ${facts.invoiceNo} instead.`);
  }
  if (facts.sellerGstin && facts.filed) {
    return no(`${periodLabel(period)}'s ${reporting.returnName} for ${facts.sellerGstin} is marked filed, so ${facts.invoiceNo} can't be cancelled; make a credit note instead.`);
  }
  const confirmNotFiled = !!facts.sellerGstin && facts.today > reporting.dueDate;
  return { allowed: true, reason: null, creditNoteInstead: false, confirmNotFiled, period, ...reporting };
}
