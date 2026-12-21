/**
 * GSTR-1 (outward supplies) for one GSTIN and period, as the JSON the GST offline tool and
 * portal accept, plus a preview and a list of problems. Pure functions over plain records,
 * so the rules can be tested without a database.
 *
 * Sections: B2B (invoices to registered buyers, by their GSTIN) and CDNR (credit notes for
 * them); for unregistered buyers B2CS (small, net of returns), B2CL (inter-state invoices above
 * the threshold) and CDNUR (credit notes for B2CL invoices); nil / exempt / non-GST, the HSN
 * summary (B2B and B2C tables) and the document summary.
 *
 * The JSON layout follows the GSTR-1 offline tool. Import the file into the current tool
 * before filing: the format changes from time to time (see GSTR1_JSON_VERSION).
 */

import { round2, round3 } from '@pos/contracts';

/** The offline tool version this layout was written against; check against the current tool. */
export const GSTR1_JSON_VERSION = 'GST3.2.1';

/**
 * Inter-state B2C invoices above this value (₹) are reported one by one in B2CL; the rest are
 * summarised in B2CS. ₹1,00,000 from 1 August 2024 (was ₹2,50,000); check it is still current.
 */
export const B2CL_THRESHOLD = 100000;

export type Gstr1Line = {
  itemName: string;
  hsnCode: string | null;
  uqc: string | null;
  supplyType: 'TAXABLE' | 'NIL_RATED' | 'EXEMPT' | 'NON_GST';
  taxRate: number;
  /** Base-unit quantity. */
  qty: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
};

export type Gstr1Invoice = {
  invoiceNo: string;
  documentSeries: string | null;
  createdAt: Date;
  cancelled: boolean;
  taxpayerType: 'REGULAR' | 'COMPOSITION' | 'UNREGISTERED';
  /** For a composition sale: the category (and so the rate) it was made under. */
  compositionCategory?: 'MANUFACTURER' | 'TRADER' | 'RESTAURANT' | 'SERVICES' | null;
  sellerGstin: string | null;
  sellerStateCode: string | null;
  placeOfSupplyStateCode: string | null;
  /** A registered buyer's GSTIN: the invoice goes in B2B, its credit notes in CDNR. */
  buyerGstin?: string | null;
  grandTotal: number;
  lines: Gstr1Line[];
};

export type Gstr1Return = {
  returnNo: string;
  documentSeries: string | null;
  createdAt: Date;
  totalAmount: number;
  /** The sale the goods came back from (it may be from an earlier period). */
  invoice: Gstr1Invoice;
  lines: Array<{ saleLine: Gstr1Line; qty: number; taxable: number; cgst: number; sgst: number; igst: number }>;
};

export type Gstr1Problem = { severity: 'error' | 'warning'; message: string };

/**
 * IFF (quarterly filers' first two months) takes at most this value (₹) of B2B invoices a month;
 * the rest are reported in the quarter's GSTR-1. ₹50 lakh; check it is still current.
 */
export const IFF_INVOICE_LIMIT = 5_000_000;

/** What buildGstr1 needs: a GSTIN's documents for a month or quarter. */
export type Gstr1Input = {
  gstin: string;
  /** Filing period as the portal writes it: MMYYYY of the period's (last) month. */
  fp: string;
  timeZone: string;
  /** Every invoice of this GSTIN made in the period, cancelled ones included. */
  invoices: Gstr1Invoice[];
  /** Every credit note (return) of this GSTIN's sales made in the period. */
  returns: Gstr1Return[];
  /** Invoices made in the period with no GSTIN recorded (left out; reported as a problem). */
  invoicesWithoutGstin: number;
  /**
   * B2B invoices and CDNR credit notes already furnished in IFF (a quarterly filer's first two
   * months): left out of B2B and CDNR, still counted in the HSN, nil and document summaries.
   */
  furnished?: { invoiceNos: ReadonlySet<string>; returnNos: ReadonlySet<string> };
};


/** dd-mm-yyyy in `timeZone`, the date format GST returns use. */
function gstDate(at: Date, timeZone: string) {
  const [year, month, day] = new Intl.DateTimeFormat('en-CA', { timeZone }).format(at).split('-');
  return `${day}-${month}-${year}`;
}

/** The state an invoice's seller is in: as recorded, else the GSTIN's first two digits. */
function sellerState(invoice: Gstr1Invoice, gstin: string) {
  return invoice.sellerStateCode ?? gstin.slice(0, 2);
}

function placeOfSupply(invoice: Gstr1Invoice, gstin: string) {
  return invoice.placeOfSupplyStateCode ?? sellerState(invoice, gstin);
}

function isInterState(invoice: Gstr1Invoice, gstin: string) {
  return placeOfSupply(invoice, gstin) !== sellerState(invoice, gstin);
}

/** B2B: an invoice to a registered buyer. */
export function isB2b(invoice: Gstr1Invoice) {
  return !!invoice.buyerGstin;
}

/** B2CL: an inter-state invoice to an unregistered buyer above the threshold. */
export function isB2cl(invoice: Gstr1Invoice, gstin: string) {
  return !isB2b(invoice) && isInterState(invoice, gstin) && invoice.grandTotal > B2CL_THRESHOLD;
}

type Amounts = { txval: number; iamt: number; camt: number; samt: number };
const zeroAmounts = (): Amounts => ({ txval: 0, iamt: 0, camt: 0, samt: 0 });
function addAmounts(into: Amounts, line: { taxable: number; igst: number; cgst: number; sgst: number }, sign: 1 | -1) {
  into.txval = round2(into.txval + sign * line.taxable);
  into.iamt = round2(into.iamt + sign * line.igst);
  into.camt = round2(into.camt + sign * line.cgst);
  into.samt = round2(into.samt + sign * line.sgst);
}

/**
 * Items of one invoice or note, its taxable lines grouped by rate. B2CL and CDNUR are always
 * inter-state (IGST only); B2B and CDNR carry CGST and SGST too.
 */
function itemsByRate(lines: Array<{ rate: number; taxable: number; igst: number; cgst: number; sgst: number }>, allTaxes = false) {
  const byRate = new Map<number, Amounts>();
  for (const line of lines) {
    const amounts = byRate.get(line.rate) ?? zeroAmounts();
    addAmounts(amounts, line, 1);
    byRate.set(line.rate, amounts);
  }
  return [...byRate.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rt, amounts], idx) => ({
      num: idx + 1,
      itm_det: allTaxes
        ? { rt, txval: amounts.txval, iamt: amounts.iamt, camt: amounts.camt, samt: amounts.samt, csamt: 0 }
        : { rt, txval: amounts.txval, iamt: amounts.iamt, csamt: 0 }
    }));
}

/** The number part after the last "/" or "-", for ordering documents within a series. */
function documentOrder(number: string) {
  const match = number.match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function documentSummary(docs: Array<{ number: string; series: string | null; cancelled: boolean }>) {
  const bySeries = new Map<string, Array<{ number: string; cancelled: boolean }>>();
  for (const doc of docs) {
    const series = doc.series ?? doc.number.replace(/[-/]?\d+$/, '');
    bySeries.set(series, [...(bySeries.get(series) ?? []), doc]);
  }
  return [...bySeries.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([series, list]) => {
      const sorted = [...list].sort((a, b) => documentOrder(a.number) - documentOrder(b.number));
      const cancel = list.filter((doc) => doc.cancelled).length;
      return { series, from: sorted[0].number, to: sorted[sorted.length - 1].number, totnum: list.length, cancel, net_issue: list.length - cancel };
    });
}

function hsnJson({ num, hsn_sc, desc, uqc, qty, rt, txval, iamt, camt, samt, csamt }: { num: number; hsn_sc: string; desc: string; uqc: string; qty: number; rt: number; csamt: number } & Amounts) {
  return { num, hsn_sc, desc, uqc, qty, rt, txval, iamt, camt, samt, csamt };
}

/** Invoices to registered buyers that IFF would take, oldest first up to IFF_INVOICE_LIMIT; the rest are left for the quarter. */
export function iffInvoiceSelection(invoices: Gstr1Invoice[]) {
  const b2b = invoices
    .filter((inv) => inv.taxpayerType === 'REGULAR' && !inv.cancelled && isB2b(inv))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.invoiceNo.localeCompare(b.invoiceNo));
  const included: string[] = [];
  const left: string[] = [];
  let value = 0;
  for (const invoice of b2b) {
    if (left.length === 0 && round2(value + invoice.grandTotal) <= IFF_INVOICE_LIMIT) {
      value = round2(value + invoice.grandTotal);
      included.push(invoice.invoiceNo);
    } else {
      left.push(invoice.invoiceNo);
    }
  }
  return { included, left, value };
}

/** CDNR credit notes: those on invoices to registered buyers (all of them go in IFF). */
export function cdnrReturnNos(returns: Gstr1Return[]) {
  return returns.filter((ret) => ret.invoice.taxpayerType === 'REGULAR' && isB2b(ret.invoice)).map((ret) => ret.returnNo);
}

/**
 * IFF for one month of a quarterly filer: the month's B2B invoices (up to IFF_INVOICE_LIMIT,
 * oldest first) and CDNR credit notes, in the GSTR-1 layout. Built by buildGstr1 so the two
 * never differ; the quarter's GSTR-1 then leaves these out (`furnished`).
 */
export function buildIff(input: Omit<Gstr1Input, 'furnished'>) {
  const selection = iffInvoiceSelection(input.invoices);
  const full = buildGstr1({ ...input, furnished: { invoiceNos: new Set(selection.left), returnNos: new Set() } });
  const problems: Gstr1Problem[] = full.problems.filter((problem) => problem.message.includes("this business's own GSTIN") || problem.message.includes('no GSTIN recorded'));
  if (selection.left.length > 0) {
    problems.push({
      severity: 'warning',
      message: `IFF takes at most ₹${IFF_INVOICE_LIMIT.toLocaleString('en-IN')} of B2B invoices a month. ${selection.left.length} invoice(s) over it (${selection.left.join(', ')}) are left for the quarter's GSTR-1.`
    });
  }
  const { b2b, cdnr } = full.json as { b2b?: unknown; cdnr?: unknown };
  return {
    json: { gstin: input.gstin, fp: input.fp, version: GSTR1_JSON_VERSION, hash: 'hash', ...(b2b ? { b2b } : {}), ...(cdnr ? { cdnr } : {}) },
    problems,
    summary: {
      b2b: full.summary.b2b,
      cdnr: full.summary.cdnr,
      invoiceValue: selection.value,
      limit: IFF_INVOICE_LIMIT,
      leftForQuarter: selection.left
    }
  };
}

export function buildGstr1(input: Gstr1Input) {
  const { gstin, timeZone } = input;
  const problems: Gstr1Problem[] = [];

  const composition = input.invoices.filter((inv) => inv.taxpayerType === 'COMPOSITION');
  if (composition.length > 0) {
    problems.push({
      severity: 'warning',
      message: `${composition.length} sale(s) made as a composition taxpayer are left out: they go in CMP-08, not GSTR-1`
    });
  }
  if (input.invoicesWithoutGstin > 0) {
    problems.push({
      severity: 'warning',
      message: `${input.invoicesWithoutGstin} sale(s) in this period have no GSTIN recorded (their branch had none) and are left out`
    });
  }

  const reported = input.invoices.filter((inv) => inv.taxpayerType === 'REGULAR' && !inv.cancelled);
  const reportedReturns = input.returns.filter((ret) => ret.invoice.taxpayerType === 'REGULAR');

  // The portal rejects a B2B invoice or credit note whose buyer GSTIN is the seller's own.
  const toSelf = [
    ...reported.filter((inv) => isB2b(inv) && inv.buyerGstin!.toUpperCase() === gstin.toUpperCase()).map((inv) => inv.invoiceNo),
    ...reportedReturns.filter((ret) => isB2b(ret.invoice) && ret.invoice.buyerGstin!.toUpperCase() === gstin.toUpperCase()).map((ret) => ret.returnNo)
  ];
  if (toSelf.length > 0) {
    problems.push({
      severity: 'error',
      message: `The buyer's GSTIN is this business's own GSTIN on ${toSelf.join(', ')}; the GST portal rejects these. Cancel the invoice (or credit note the sale) and bill the right customer.`
    });
  }

  // Lines missing what the HSN summary needs.
  const missingHsn = new Set<string>();
  const missingUqc = new Set<string>();
  for (const line of [...reported.flatMap((inv) => inv.lines), ...reportedReturns.flatMap((ret) => ret.lines.map((l) => l.saleLine))]) {
    if (!line.hsnCode) missingHsn.add(line.itemName);
    if (!line.uqc) missingUqc.add(line.itemName);
  }
  if (missingHsn.size > 0) {
    problems.push({ severity: 'error', message: `No HSN code on: ${[...missingHsn].sort().join(', ')}. Add it in Items; sales keep the code they were made with, so fix these sales' items before the next period too.` });
  }
  if (missingUqc.size > 0) {
    problems.push({ severity: 'error', message: `No GST unit (UQC) on: ${[...missingUqc].sort().join(', ')}.` });
  }

  // B2CS, B2CL and nil-rated sales.
  const b2cs = new Map<string, { sply_ty: 'INTRA' | 'INTER'; pos: string; rt: number } & Amounts>();
  type NilKey = 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
  const nil = new Map<NilKey, { nil_amt: number; expt_amt: number; ngsup_amt: number }>();
  const b2cl = new Map<string, Array<{ inum: string; idt: string; val: number; itms: ReturnType<typeof itemsByRate> }>>();
  type B2bInvoice = { inum: string; idt: string; val: number; pos: string; rchrg: 'N'; inv_typ: 'R'; itms: ReturnType<typeof itemsByRate> };
  const b2b = new Map<string, B2bInvoice[]>();

  const addLine = (invoice: Gstr1Invoice, line: Gstr1Line, amounts: { taxable: number; igst: number; cgst: number; sgst: number }, sign: 1 | -1) => {
    const inter = isInterState(invoice, gstin);
    if (line.supplyType !== 'TAXABLE') {
      const key: NilKey = isB2b(invoice) ? (inter ? 'INTRB2B' : 'INTRAB2B') : inter ? 'INTRB2C' : 'INTRAB2C';
      const row = nil.get(key) ?? { nil_amt: 0, expt_amt: 0, ngsup_amt: 0 };
      const field = line.supplyType === 'NIL_RATED' ? 'nil_amt' : line.supplyType === 'EXEMPT' ? 'expt_amt' : 'ngsup_amt';
      row[field] = round2(row[field] + sign * amounts.taxable);
      nil.set(key, row);
      return;
    }
    const pos = placeOfSupply(invoice, gstin);
    const key = `${inter ? 'INTER' : 'INTRA'}|${pos}|${line.taxRate}`;
    const row = b2cs.get(key) ?? { sply_ty: inter ? ('INTER' as const) : ('INTRA' as const), pos, rt: line.taxRate, ...zeroAmounts() };
    addAmounts(row, amounts, sign);
    b2cs.set(key, row);
  };

  const furnishedInvoice = (invoice: Gstr1Invoice) => input.furnished?.invoiceNos.has(invoice.invoiceNo) ?? false;
  const furnishedReturn = (ret: Gstr1Return) => input.furnished?.returnNos.has(ret.returnNo) ?? false;
  for (const invoice of reported) {
    if (isB2b(invoice)) {
      // Nil-rated lines of a B2B invoice go in the nil section, as supplies to registered persons.
      for (const line of invoice.lines.filter((l) => l.supplyType !== 'TAXABLE')) addLine(invoice, line, line, 1);
      if (furnishedInvoice(invoice)) continue;
      const ctin = invoice.buyerGstin!;
      const taxableLines = invoice.lines.filter((line) => line.supplyType === 'TAXABLE');
      b2b.set(ctin, [
        ...(b2b.get(ctin) ?? []),
        {
          inum: invoice.invoiceNo,
          idt: gstDate(invoice.createdAt, timeZone),
          val: round2(invoice.grandTotal),
          pos: placeOfSupply(invoice, gstin),
          rchrg: 'N',
          inv_typ: 'R',
          itms: itemsByRate(taxableLines.map((line) => ({ rate: line.taxRate, ...line })), true)
        }
      ]);
      continue;
    }
    if (isB2cl(invoice, gstin)) {
      const pos = placeOfSupply(invoice, gstin);
      const taxableLines = invoice.lines.filter((line) => line.supplyType === 'TAXABLE');
      b2cl.set(pos, [
        ...(b2cl.get(pos) ?? []),
        {
          inum: invoice.invoiceNo,
          idt: gstDate(invoice.createdAt, timeZone),
          val: round2(invoice.grandTotal),
          itms: itemsByRate(taxableLines.map((line) => ({ rate: line.taxRate, ...line })))
        }
      ]);
      // Nil-rated lines of a B2CL invoice still go in the nil section.
      for (const line of invoice.lines.filter((l) => l.supplyType !== 'TAXABLE')) addLine(invoice, line, line, 1);
      continue;
    }
    for (const line of invoice.lines) addLine(invoice, line, line, 1);
  }

  // Credit notes: for B2B invoices, reported one by one under the buyer (CDNR); for B2CL
  // invoices, one by one (CDNUR); otherwise they reduce B2CS and nil figures of this period.
  const cdnur: Array<{ typ: 'B2CL'; ntty: 'C'; nt_num: string; nt_dt: string; pos: string; val: number; itms: ReturnType<typeof itemsByRate> }> = [];
  type CdnrNote = { ntty: 'C'; nt_num: string; nt_dt: string; pos: string; rchrg: 'N'; inv_typ: 'R'; val: number; itms: ReturnType<typeof itemsByRate> };
  const cdnr = new Map<string, CdnrNote[]>();
  for (const ret of reportedReturns) {
    if (isB2b(ret.invoice)) {
      for (const line of ret.lines.filter((l) => l.saleLine.supplyType !== 'TAXABLE')) addLine(ret.invoice, line.saleLine, line, -1);
      if (furnishedReturn(ret)) continue;
      const ctin = ret.invoice.buyerGstin!;
      const taxableLines = ret.lines.filter((line) => line.saleLine.supplyType === 'TAXABLE');
      cdnr.set(ctin, [
        ...(cdnr.get(ctin) ?? []),
        {
          ntty: 'C',
          nt_num: ret.returnNo,
          nt_dt: gstDate(ret.createdAt, timeZone),
          pos: placeOfSupply(ret.invoice, gstin),
          rchrg: 'N',
          inv_typ: 'R',
          val: round2(ret.totalAmount),
          itms: itemsByRate(taxableLines.map((line) => ({ rate: line.saleLine.taxRate, ...line })), true)
        }
      ]);
      continue;
    }
    if (isB2cl(ret.invoice, gstin)) {
      const taxableLines = ret.lines.filter((line) => line.saleLine.supplyType === 'TAXABLE');
      cdnur.push({
        typ: 'B2CL',
        ntty: 'C',
        nt_num: ret.returnNo,
        nt_dt: gstDate(ret.createdAt, timeZone),
        pos: placeOfSupply(ret.invoice, gstin),
        val: round2(ret.totalAmount),
        itms: itemsByRate(taxableLines.map((line) => ({ rate: line.saleLine.taxRate, ...line })))
      });
      for (const line of ret.lines.filter((l) => l.saleLine.supplyType !== 'TAXABLE')) addLine(ret.invoice, line.saleLine, line, -1);
      continue;
    }
    for (const line of ret.lines) addLine(ret.invoice, line.saleLine, line, -1);
  }

  const b2csRows = [...b2cs.values()]
    .filter((row) => row.txval !== 0 || row.iamt !== 0 || row.camt !== 0 || row.samt !== 0)
    .sort((a, b) => a.sply_ty.localeCompare(b.sply_ty) || a.pos.localeCompare(b.pos) || a.rt - b.rt);
  const negative = b2csRows.filter((row) => row.txval < 0);
  if (negative.length > 0) {
    problems.push({
      severity: 'warning',
      message: `Returns are larger than sales in ${negative.length} B2CS row(s) (state ${negative.map((r) => `${r.pos} at ${r.rt}%`).join(', ')}); check them before filing`
    });
  }

  // HSN summary: every reported line, less returns, by HSN, unit and rate; supplies to
  // registered buyers (B2B) and to others (B2C) in separate tables.
  type HsnRow = { typ: 'B2B' | 'B2C'; hsn_sc: string; desc: string; uqc: string; rt: number; qty: number } & Amounts;
  const hsn = new Map<string, HsnRow>();
  const addHsn = (invoice: Gstr1Invoice, line: Gstr1Line, amounts: { qty: number; taxable: number; igst: number; cgst: number; sgst: number }, sign: 1 | -1) => {
    if (!line.hsnCode || !line.uqc) return; // reported as an error above
    const typ = isB2b(invoice) ? 'B2B' : 'B2C';
    const key = `${typ}|${line.hsnCode}|${line.uqc}|${line.taxRate}`;
    const row = hsn.get(key) ?? { typ, hsn_sc: line.hsnCode, desc: line.itemName.slice(0, 30), uqc: line.uqc, rt: line.taxRate, qty: 0, ...zeroAmounts() };
    row.qty = round3(row.qty + sign * amounts.qty);
    addAmounts(row, amounts, sign);
    hsn.set(key, row);
  };
  for (const invoice of reported) for (const line of invoice.lines) addHsn(invoice, line, line, 1);
  for (const ret of reportedReturns) for (const line of ret.lines) addHsn(ret.invoice, line.saleLine, line, -1);
  const hsnTable = (typ: HsnRow['typ']) =>
    [...hsn.values()]
      .filter((row) => row.typ === typ)
      .sort((a, b) => a.hsn_sc.localeCompare(b.hsn_sc) || a.uqc.localeCompare(b.uqc) || a.rt - b.rt)
      .map((row, idx) => ({ num: idx + 1, ...row, csamt: 0 }));
  const hsnB2b = hsnTable('B2B');
  const hsnB2c = hsnTable('B2C');
  const hsnRows = [...hsnB2b, ...hsnB2c];

  // Document summary: invoices (cancelled ones counted) and credit notes, per series.
  const regularInvoices = input.invoices.filter((inv) => inv.taxpayerType === 'REGULAR');
  const invoiceDocs = documentSummary(regularInvoices.map((inv) => ({ number: inv.invoiceNo, series: inv.documentSeries, cancelled: inv.cancelled })));
  const creditDocs = documentSummary(reportedReturns.map((ret) => ({ number: ret.returnNo, series: ret.documentSeries, cancelled: false })));
  const tooLong = [...regularInvoices.map((inv) => inv.invoiceNo), ...reportedReturns.map((ret) => ret.returnNo)].filter((n) => n.length > 16);
  if (tooLong.length > 0) {
    problems.push({
      severity: 'warning',
      message: `${tooLong.length} document number(s) are longer than GST's 16 characters (e.g. ${tooLong[0]}); these are from before GST numbering and the portal may reject them`
    });
  }

  const docDetails = [
    ...(invoiceDocs.length > 0
      ? [{ doc_num: 1, doc_typ: 'Invoices for outward supply', docs: invoiceDocs.map(({ series: _series, ...doc }, idx) => ({ num: idx + 1, ...doc })) }]
      : []),
    ...(creditDocs.length > 0
      ? [{ doc_num: 5, doc_typ: 'Credit Note', docs: creditDocs.map(({ series: _series, ...doc }, idx) => ({ num: idx + 1, ...doc })) }]
      : [])
  ];

  const nilRows = (['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C'] as const)
    .filter((key) => nil.has(key))
    .map((key) => ({ sply_ty: key, ...nil.get(key)! }));

  const json = {
    gstin,
    fp: input.fp,
    version: GSTR1_JSON_VERSION,
    hash: 'hash',
    ...(b2b.size > 0 ? { b2b: [...b2b.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ctin, inv]) => ({ ctin, inv })) } : {}),
    ...(b2cl.size > 0 ? { b2cl: [...b2cl.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([pos, inv]) => ({ pos, inv })) } : {}),
    ...(b2csRows.length > 0
      ? { b2cs: b2csRows.map((row) => ({ sply_ty: row.sply_ty, rt: row.rt, typ: 'OE', pos: row.pos, txval: row.txval, iamt: row.iamt, camt: row.camt, samt: row.samt, csamt: 0 })) }
      : {}),
    ...(cdnr.size > 0 ? { cdnr: [...cdnr.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ctin, nt]) => ({ ctin, nt })) } : {}),
    ...(cdnur.length > 0 ? { cdnur } : {}),
    ...(nilRows.length > 0 ? { nil: { inv: nilRows.map((row) => ({ sply_ty: row.sply_ty, expt_amt: row.expt_amt, nil_amt: row.nil_amt, ngsup_amt: row.ngsup_amt })) } } : {}),
    ...(hsnRows.length > 0
      ? {
          hsn: {
            ...(hsnB2b.length > 0 ? { hsn_b2b: hsnB2b.map(hsnJson) } : {}),
            ...(hsnB2c.length > 0 ? { hsn_b2c: hsnB2c.map(hsnJson) } : {})
          }
        }
      : {}),
    ...(docDetails.length > 0 ? { doc_issue: { doc_det: docDetails } } : {})
  };

  return {
    json,
    problems,
    summary: {
      invoices: reported.length,
      cancelledInvoices: regularInvoices.length - reported.length,
      creditNotes: reportedReturns.length,
      b2b: [...b2b.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([ctin, invs]) => invs.map((inv) => ({ ctin, ...inv }))),
      cdnr: [...cdnr.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([ctin, notes]) => notes.map((note) => ({ ctin, ...note }))),
      b2cs: b2csRows,
      b2cl: [...b2cl.entries()].flatMap(([pos, invs]) => invs.map((inv) => ({ pos, ...inv }))),
      cdnur,
      nil: nilRows,
      hsn: hsnRows,
      documents: { invoices: invoiceDocs, creditNotes: creditDocs }
    }
  };
}
