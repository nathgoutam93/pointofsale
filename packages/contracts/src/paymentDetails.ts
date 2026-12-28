import qrcode from 'qrcode-generator';
import { z } from 'zod';
import type { ReceiptField } from './receiptLayout.js';

// How a customer pays what a bill still owes: the business's (or a branch's own) bank account
// and UPI ID, printed on the bill, and a UPI QR for the amount owed.

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const UPI_ID_PATTERN = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);

export const bankAccountTypeSchema = z.enum(['SAVINGS', 'CURRENT', 'OVERDRAFT', 'CASH_CREDIT']);
export type BankAccountType = z.infer<typeof bankAccountTypeSchema>;

const ACCOUNT_TYPE_LABEL: Record<BankAccountType, string> = {
  SAVINGS: 'Savings',
  CURRENT: 'Current',
  OVERDRAFT: 'OD',
  CASH_CREDIT: 'CC'
};

/**
 * A bank account and/or UPI ID to be paid into. The account is all or nothing (holder, bank,
 * number and IFSC); either it or a UPI ID must be there.
 */
export const bankDetailsSchema = z
  .object({
    accountName: optionalText(100),
    bankName: optionalText(100),
    accountNo: optionalText(18).refine((value) => value === null || /^[0-9]{9,18}$/.test(value), 'An account number is 9 to 18 digits'),
    ifsc: optionalText(11)
      .transform((value) => value?.toUpperCase() ?? null)
      .refine((value) => value === null || IFSC_PATTERN.test(value), 'An IFSC is 4 letters, a 0, then 6 letters or digits (e.g. HDFC0001234)'),
    branch: optionalText(100),
    accountType: bankAccountTypeSchema.nullish().transform((value) => value ?? null),
    upiId: optionalText(256).refine((value) => value === null || UPI_ID_PATTERN.test(value), 'A UPI ID looks like name@bank')
  })
  .superRefine((details, ctx) => {
    const account = [details.accountName, details.bankName, details.accountNo, details.ifsc];
    if (account.some(Boolean) && !account.every(Boolean)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'A bank account needs the holder name, bank, account number and IFSC', path: ['accountNo'] });
    }
    if (!account.some(Boolean) && !details.upiId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a bank account or a UPI ID', path: ['upiId'] });
    }
  });
export type BankDetails = z.infer<typeof bankDetailsSchema>;

/** Bank details as stored (JSON, maybe written by another version): null when not valid. */
export function readBankDetails(raw: unknown): BankDetails | null {
  if (raw === null || raw === undefined) return null;
  const parsed = bankDetailsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** What a bill prints to be paid: the account lines, and the UPI ID its QR pays (null for none). */
export type InvoicePayTo = { payeeName: string; fields: ReceiptField[]; upiId: string | null };

/**
 * What a branch's bills print to be paid: its own bank details when it has them, else the
 * business's, as far as the business's switches allow. null when nothing is to be printed.
 */
export function invoicePayTo(
  business: { name: string; bankDetails?: unknown; printBankDetails?: boolean; printPaymentQr?: boolean },
  branch?: { bankDetails?: unknown } | null
): InvoicePayTo | null {
  const details = readBankDetails(branch?.bankDetails) ?? readBankDetails(business.bankDetails);
  if (!details) return null;
  const fields: ReceiptField[] = [];
  if (business.printBankDetails && details.accountNo) {
    fields.push(
      { label: 'Bank', value: [details.bankName, details.branch].filter(Boolean).join(', '), fullLine: true },
      { label: 'A/c name', value: details.accountName ?? '', fullLine: true },
      { label: 'A/c no.', value: `${details.accountNo}${details.accountType ? ` (${ACCOUNT_TYPE_LABEL[details.accountType]})` : ''}`, fullLine: true },
      { label: 'IFSC', value: details.ifsc ?? '', fullLine: true }
    );
  }
  if (business.printBankDetails && details.upiId) fields.push({ label: 'UPI', value: details.upiId, fullLine: true });
  const upiId = business.printPaymentQr ? details.upiId : null;
  if (fields.length === 0 && !upiId) return null;
  return { payeeName: details.accountName ?? business.name, fields, upiId };
}

/** A UPI payment link (NPCI's upi://pay) for `amount`, with the bill's number as its note. */
export function upiPayUrl(payment: { upiId: string; payeeName: string; amount: number; note: string }) {
  const params = [
    ['pa', payment.upiId],
    ['pn', payment.payeeName],
    ['am', payment.amount.toFixed(2)],
    ['cu', 'INR'],
    ['tn', payment.note]
  ];
  return `upi://pay?${params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}`;
}

/** Dark modules of `text` as a QR code (error correction M), row by row. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, col) => qr.isDark(row, col)));
}

const QR_QUIET_ZONE = 4;

/** An SVG path of the QR code's dark modules, with a quiet zone of 4 around it; `size` is the side. */
export function qrPath(text: string) {
  const modules = qrModules(text);
  let d = '';
  modules.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      let end = x;
      while (row[end]) end += 1;
      d += `M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h${end - x}v1h-${end - x}z`;
      x = end;
    }
  });
  return { d, size: modules.length + QR_QUIET_ZONE * 2 };
}

/** The QR code as an SVG element (crisp at any size). `label` is read out by screen readers. */
export function qrSvg(text: string, className: string, label: string) {
  const { d, size } = qrPath(text);
  const escaped = label.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<svg class="${className}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="${escaped}"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
