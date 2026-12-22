/**
 * A GSTR-9 (annual return) working report for one GSTIN and financial year, from the same
 * figures as GSTR-1 and GSTR-3B: outward supplies (Tables 4 and 5), input tax credit from
 * purchases and what went back (Tables 6 and 7), and the HSN summaries (Tables 17 and 18), with
 * the year month by month to reconcile against the returns filed.
 *
 * It is a working report, not the return: tax paid (Table 9) comes from the GSTR-3Bs as filed,
 * ITC must be checked against GSTR-2B, and amendments made on the portal aren't seen here. Pure
 * functions over buildGstr1's results, so the rules can be tested without a database.
 */

import { round2, round3 } from '@pos/contracts';
import type { buildGstr1 } from './gstr1';

type Gstr1Result = ReturnType<typeof buildGstr1>;

/** GSTR-9 is optional when the year's aggregate turnover is at most this (₹2 crore); check it is still current. */
export const GSTR9_OPTIONAL_UP_TO = 20_000_000;

export type TaxRow = { txval: number; iamt: number; camt: number; samt: number };
type Items = Array<{ itm_det: { txval: number; iamt: number; camt: number; samt: number } }>;

const zero = (): TaxRow => ({ txval: 0, iamt: 0, camt: 0, samt: 0 });
const add = (into: TaxRow, row: { txval: number; iamt: number; camt: number; samt: number }, sign = 1) => {
  into.txval = round2(into.txval + sign * row.txval);
  into.iamt = round2(into.iamt + sign * row.iamt);
  into.camt = round2(into.camt + sign * row.camt);
  into.samt = round2(into.samt + sign * row.samt);
  return into;
};
const sumItems = (docs: Array<{ itms: Items }>) => docs.reduce((total, doc) => doc.itms.reduce((acc, item) => add(acc, item.itm_det), total), zero());
const tax = (row: TaxRow) => round2(row.iamt + row.camt + row.samt);

/** Tax only (no taxable value), as ITC rows are. */
export type ItcRow = { iamt: number; camt: number; samt: number };

/** Purchases bought under the GSTIN in the year that count for ITC, and the GST of goods sent back. */
export type YearItc = {
  purchases: number;
  /** Taxable value of those purchases. */
  taxable: number;
  claimed: ItcRow;
  purchaseReturns: number;
  reversed: ItcRow;
};

/** A purchase line for the inward HSN summary, with the item's HSN and unit as they are now. */
export type InwardLine = { hsnCode: string | null; uqc: string | null; itemName: string; taxRate: number; qty: number; taxable: number; igst: number; cgst: number; sgst: number };

/** Outward figures of one GSTR-1: supplies with tax (net of B2C small returns), credit notes, and nil / exempt / non-GST. */
function outward(gstr1: Gstr1Result) {
  const { summary } = gstr1;
  const b2b = sumItems(summary.b2b as unknown as Array<{ itms: Items }>);
  const b2c = add(
    summary.b2cs.reduce((acc, row) => add(acc, row), zero()),
    sumItems(summary.b2cl as unknown as Array<{ itms: Items }>)
  );
  const creditNotes = add(sumItems(summary.cdnr as unknown as Array<{ itms: Items }>), sumItems(summary.cdnur as unknown as Array<{ itms: Items }>));
  const nil = summary.nil.reduce(
    (acc, row) => ({ nil: round2(acc.nil + row.nil_amt), exempt: round2(acc.exempt + row.expt_amt), nonGst: round2(acc.nonGst + row.ngsup_amt) }),
    { nil: 0, exempt: 0, nonGst: 0 }
  );
  const net = add(add(add(zero(), b2c), b2b), creditNotes, -1);
  return { b2c, b2b, creditNotes, net, nil };
}

export function buildGstr9(input: {
  gstin: string;
  fy: number;
  /** GSTR-1 built for the whole year. */
  year: Gstr1Result;
  /** GSTR-1 and ITC of each month, April to March. */
  months: Array<{ month: string; gstr1: Gstr1Result; itc: YearItc }>;
  itc: YearItc;
  inward: InwardLine[];
  /** The business's aggregate turnover in the year (all GSTINs), for the ₹2 crore note. */
  aggregateTurnover: number;
}) {
  const year = outward(input.year);
  const exemptTotal = round2(year.nil.nil + year.nil.exempt + year.nil.nonGst);
  const problems: Array<{ severity: 'error' | 'warning'; message: string }> = [];

  // What GSTR-1 would say for the year, less anything that is only a warning there.
  for (const problem of input.year.problems) {
    if (problem.severity === 'error') problems.push(problem);
  }
  if (input.aggregateTurnover <= GSTR9_OPTIONAL_UP_TO) {
    problems.push({
      severity: 'warning',
      message: `The business's turnover this year (₹${input.aggregateTurnover.toLocaleString('en-IN')}) is up to ₹2 crore, so GSTR-9 is optional. File it anyway if your accountant advises.`
    });
  }
  const missingHsn = input.inward.filter((line) => !line.hsnCode || !line.uqc).map((line) => line.itemName);
  if (missingHsn.length > 0) {
    problems.push({ severity: 'warning', message: `Purchased items without an HSN code or GST unit are left out of the inward HSN summary (Table 18): ${[...new Set(missingHsn)].sort().join(', ')}.` });
  }

  const claimed = input.itc.claimed;
  const reversed = input.itc.reversed;
  const netItc = { iamt: round2(claimed.iamt - reversed.iamt), camt: round2(claimed.camt - reversed.camt), samt: round2(claimed.samt - reversed.samt) };

  // Table 17: outward HSN, registered and unregistered buyers together.
  type Hsn = { hsn_sc: string; desc: string; uqc: string; rt: number; qty: number } & TaxRow;
  const merge = (rows: Array<Hsn>) => {
    const byKey = new Map<string, Hsn>();
    for (const row of rows) {
      const key = `${row.hsn_sc}|${row.uqc}|${row.rt}`;
      const into = byKey.get(key) ?? { hsn_sc: row.hsn_sc, desc: row.desc, uqc: row.uqc, rt: row.rt, qty: 0, ...zero() };
      into.qty = round3(into.qty + row.qty);
      add(into, row);
      byKey.set(key, into);
    }
    return [...byKey.values()].sort((a, b) => a.hsn_sc.localeCompare(b.hsn_sc) || a.uqc.localeCompare(b.uqc) || a.rt - b.rt);
  };
  const hsnOutward = merge(input.year.summary.hsn as Hsn[]);
  const hsnInward = merge(
    input.inward
      .filter((line) => line.hsnCode && line.uqc)
      .map((line) => ({ hsn_sc: line.hsnCode!, desc: line.itemName.slice(0, 30), uqc: line.uqc!, rt: line.taxRate, qty: line.qty, txval: line.taxable, iamt: line.igst, camt: line.cgst, samt: line.sgst }))
  );

  const months = input.months.map(({ month, gstr1, itc }) => {
    const figures = outward(gstr1);
    return {
      month,
      taxable: figures.net.txval,
      tax: tax(figures.net),
      creditNotes: figures.creditNotes.txval,
      exempt: round2(figures.nil.nil + figures.nil.exempt + figures.nil.nonGst),
      itc: round2(itc.claimed.iamt + itc.claimed.camt + itc.claimed.samt - itc.reversed.iamt - itc.reversed.camt - itc.reversed.samt)
    };
  });

  return {
    gstin: input.gstin,
    fy: input.fy,
    aggregateTurnover: round2(input.aggregateTurnover),
    optional: input.aggregateTurnover <= GSTR9_OPTIONAL_UP_TO,
    /** Table 4: supplies on which tax is payable. 4A is net of credit notes on small B2C sales, as GSTR-1 reports them. */
    table4: { b2c: year.b2c, b2b: year.b2b, creditNotes: year.creditNotes, net: year.net },
    /** Table 5: nil rated, exempt and non-GST supplies (net of their credit notes), and the year's turnover (5N). */
    table5: { nil: year.nil.nil, exempt: year.nil.exempt, nonGst: year.nil.nonGst, total: exemptTotal, turnover: round2(year.net.txval + exemptTotal) },
    /** Table 6: ITC on purchases recorded here; Table 7: reversed on goods sent back. */
    table6: { purchases: input.itc.purchases, taxable: round2(input.itc.taxable), itc: claimed },
    table7: { purchaseReturns: input.itc.purchaseReturns, reversed },
    netItc,
    /** Table 9 "tax payable" from these figures; tax paid comes from the GSTR-3Bs filed. */
    taxPayable: { iamt: year.net.iamt, camt: year.net.camt, samt: year.net.samt },
    hsnOutward,
    hsnInward,
    months,
    problems
  };
}

export type Gstr9 = ReturnType<typeof buildGstr9>;
