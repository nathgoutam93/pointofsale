import { BadRequestException, Injectable } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { round2, toNumber } from '../common/numbers';
import { financialYearStart } from '@pos/contracts';
import { localDate, startOfLocalDay } from '../reports/zoned-dates';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../common/audit.service';
import type { SessionUser } from '../common/types';
import { buildGstr1, buildIff, cdnrReturnNos, iffInvoiceSelection, type Gstr1Invoice, type Gstr1Line } from './gstr1';
import { buildGstr3b } from './gstr3b';
import { buildGstr9, type InwardLine, type YearItc } from './gstr9';
import { buildComposition } from './composition';

const invoiceSelect = {
  invoiceNo: true,
  documentSeries: true,
  createdAt: true,
  status: true,
  taxpayerType: true,
  compositionCategory: true,
  sellerGstin: true,
  sellerStateCode: true,
  placeOfSupplyStateCode: true,
  buyerGstin: true,
  grandTotal: true,
  lines: {
    select: {
      id: true,
      itemName: true,
      hsnCode: true,
      uqc: true,
      supplyType: true,
      taxRate: true,
      qty: true,
      taxableAmount: true,
      cgstAmount: true,
      sgstAmount: true,
      igstAmount: true
    }
  }
} as const;

type InvoiceRow = {
  invoiceNo: string;
  documentSeries: string | null;
  createdAt: Date;
  status: InvoiceStatus;
  taxpayerType: 'REGULAR' | 'COMPOSITION' | 'UNREGISTERED';
  compositionCategory: Gstr1Invoice['compositionCategory'];
  sellerGstin: string | null;
  sellerStateCode: string | null;
  placeOfSupplyStateCode: string | null;
  buyerGstin: string | null;
  grandTotal: unknown;
  lines: Array<{
    id: string;
    itemName: string;
    hsnCode: string | null;
    uqc: string | null;
    supplyType: Gstr1Line['supplyType'];
    taxRate: unknown;
    qty: unknown;
    taxableAmount: unknown;
    cgstAmount: unknown;
    sgstAmount: unknown;
    igstAmount: unknown;
  }>;
};

const num = (value: unknown) => toNumber(value as Parameters<typeof toNumber>[0]);

function toLine(line: InvoiceRow['lines'][number]): Gstr1Line {
  return {
    itemName: line.itemName,
    hsnCode: line.hsnCode,
    uqc: line.uqc,
    supplyType: line.supplyType,
    taxRate: num(line.taxRate),
    qty: num(line.qty),
    taxable: num(line.taxableAmount),
    cgst: num(line.cgstAmount),
    sgst: num(line.sgstAmount),
    igst: num(line.igstAmount)
  };
}

function toInvoice(row: InvoiceRow): Gstr1Invoice {
  return {
    invoiceNo: row.invoiceNo,
    documentSeries: row.documentSeries,
    createdAt: row.createdAt,
    cancelled: row.status === InvoiceStatus.CANCELLED,
    taxpayerType: row.taxpayerType,
    compositionCategory: row.compositionCategory,
    sellerGstin: row.sellerGstin,
    sellerStateCode: row.sellerStateCode,
    placeOfSupplyStateCode: row.placeOfSupplyStateCode,
    buyerGstin: row.buyerGstin,
    grandTotal: num(row.grandTotal),
    lines: row.lines.map(toLine)
  };
}

/** "YYYY-MM" → year and month. */
function parseMonth(value: string) {
  const [year, month] = value.split('-').map(Number);
  return { year, month };
}

/** One month, a financial-year quarter, a financial year (April-March), or none of these. */
function periodKind(from: string, to: string) {
  const start = parseMonth(from);
  const end = parseMonth(to);
  const months = (end.year - start.year) * 12 + (end.month - start.month) + 1;
  if (months === 1) return 'month';
  if (months === 3 && [1, 4, 7, 10].includes(start.month)) return 'quarter';
  if (months === 12 && start.month === 4) return 'year';
  return null;
}

function assertMonthOrQuarter(from: string, to: string) {
  const kind = periodKind(from, to);
  if (kind !== 'month' && kind !== 'quarter') {
    throw new BadRequestException('Choose one month, or a quarter: April-June, July-September, October-December or January-March');
  }
}

/** A quarter's first or second month (quarters start in April, July, October, January): the months IFF is for. */
export function isIffMonth(period: string) {
  return parseMonth(period).month % 3 !== 0;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (period: string) => `${MONTH_NAMES[parseMonth(period).month - 1]} ${parseMonth(period).year}`;

type FilingType = 'GSTR1' | 'IFF';
const filingView = ({ filedBy: _filedBy, ...row }: { filedBy: string; filedAt: Date } & Record<string, unknown>) => ({ ...row, filedAt: row.filedAt.toISOString() });

/** Each month (YYYY-MM) from one to another, both included. */
function monthsBetween(from: string, to: string) {
  const months: string[] = [];
  let [year, month] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  while ((year < toYear || (year === toYear && month <= toMonth)) && months.length <= 12) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
  return months;
}

@Injectable()
export class GstService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService
  ) {}

  /** The months a GSTIN's GSTR-1 and IFF are marked filed, newest first. */
  async listFilings(gstin: string) {
    const rows = await this.prisma.gstFiling.findMany({ where: { gstin }, orderBy: [{ period: 'desc' }, { returnType: 'asc' }] });
    return rows.map(filingView);
  }

  /**
   * Marks GSTR-1 filed for each month from..to (a quarter marks its three), or a quarterly
   * filer's IFF for one month: its bills (for IFF, its B2B bills) can't be cancelled from then
   * on, only credited, and the quarter's GSTR-1 leaves out what the IFF held. Months already
   * marked stay as they were.
   */
  async markFiled(session: SessionUser, gstin: string, from: string, to: string, returnType: FilingType = 'GSTR1') {
    const periods = monthsBetween(from, to);
    if (periods.length === 0 || periods.length > 3) throw new BadRequestException('Mark a month or a quarter at a time');
    const { timezone, gstFilingFrequency } = await this.settings.ensureBusinessSettings();
    if (returnType === 'IFF') {
      if (gstFilingFrequency !== 'QUARTERLY') throw new BadRequestException('IFF is for quarterly filers: set GST filing to quarterly in Settings first');
      if (periods.length !== 1 || !isIffMonth(from)) throw new BadRequestException("IFF is filed for one month: a quarter's first or second");
    }
    const now = localDate(new Date(), timezone);
    const thisMonth = `${now.year}-${String(now.month).padStart(2, '0')}`;
    if (periods.some((period) => period >= thisMonth)) throw new BadRequestException(`A month's ${returnType === 'IFF' ? 'IFF' : 'GSTR-1'} is filed after the month ends`);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.userId }, select: { username: true } });
    const label = returnType === 'IFF' ? 'IFF' : 'GSTR-1';
    await this.prisma.$transaction(async (tx) => {
      for (const period of periods) {
        const existing = await tx.gstFiling.findUnique({ where: { gstin_returnType_period: { gstin, returnType, period } } });
        if (existing) continue;
        await tx.gstFiling.create({ data: { gstin, returnType, period, filedBy: session.userId, filedByName: user.username } });
        await this.audit.record(session, { action: `${returnType}_MARKED_FILED`, entityType: 'GstFiling', summary: `Marked ${label} for ${gstin}, ${period} as filed`, details: { gstin, period, returnType } }, tx);
      }
    });
    const marked = await this.prisma.gstFiling.findMany({ where: { gstin, returnType, period: { in: periods } }, orderBy: { period: 'desc' } });
    return marked.map(filingView);
  }

  /** Undoes a month marked filed by mistake; its bills can be cancelled again. */
  async unmarkFiled(session: SessionUser, gstin: string, period: string, returnType: FilingType = 'GSTR1') {
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.gstFiling.deleteMany({ where: { gstin, returnType, period } });
      if (count > 0) {
        const label = returnType === 'IFF' ? 'IFF' : 'GSTR-1';
        await this.audit.record(session, { action: `${returnType}_UNMARKED_FILED`, entityType: 'GstFiling', summary: `Unmarked ${label} for ${gstin}, ${period} as filed`, details: { gstin, period, returnType } }, tx);
      }
      return { removed: count > 0 };
    });
  }

  /** GSTINs there is something to file for: branches', the business's, and any on past sales. */
  async listGstins() {
    const [branches, business, sold] = await Promise.all([
      this.prisma.branch.findMany({ where: { gstin: { not: null } }, select: { gstin: true, name: true } }),
      this.settings.ensureBusinessSettings(),
      this.prisma.saleInvoice.findMany({ where: { sellerGstin: { not: null } }, distinct: ['sellerGstin'], select: { sellerGstin: true } })
    ]);
    const names = new Map<string, string[]>();
    const add = (gstin: string | null | undefined, name?: string) => {
      const key = gstin?.trim().toUpperCase();
      if (!key) return;
      names.set(key, [...(names.get(key) ?? []), ...(name ? [name] : [])]);
    };
    branches.forEach((branch) => add(branch.gstin, branch.name));
    add(business.gstNumber, 'Business GSTIN');
    sold.forEach((row) => add(row.sellerGstin));
    return [...names.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([gstin, labels]) => ({ gstin, label: labels.length ? labels.join(', ') : 'From past sales' }));
  }

  /**
   * GSTR-1 for a GSTIN over one month, or one quarter (April-June, July-September,
   * October-December, January-March) for quarterly filers.
   */
  async gstr1(gstin: string, from: string, to: string) {
    assertMonthOrQuarter(from, to);
    const furnished = periodKind(from, to) === 'quarter' ? await this.furnishedInIff(gstin, from, to) : null;
    const built = buildGstr1({ ...(await this.loadPeriod(gstin, from, to)), ...(furnished ? { furnished } : {}) });
    if (furnished && furnished.months.length > 0) {
      built.problems.push({
        severity: 'warning',
        message: `B2B invoices and their credit notes of ${furnished.months.map(monthName).join(' and ')} went in IFF, so they are left out here (${furnished.invoiceNos.size} invoice(s), ${furnished.returnNos.size} credit note(s)). If an IFF was not filed after all, undo it on this screen.`
      });
    }
    return { gstin, from, to, ...built };
  }

  /**
   * Quarterly filers: IFF for a quarter's first or second month, its B2B invoices (up to the
   * monthly limit) and CDNR credit notes.
   */
  async iff(gstin: string, month: string) {
    const { gstFilingFrequency } = await this.settings.ensureBusinessSettings();
    if (gstFilingFrequency !== 'QUARTERLY') throw new BadRequestException('IFF is for quarterly filers: set GST filing to quarterly in Settings first');
    if (!isIffMonth(month)) throw new BadRequestException(`IFF is for a quarter's first two months; ${monthName(month)}'s B2B invoices go in the quarter's GSTR-1`);
    return { gstin, month, ...buildIff(await this.loadPeriod(gstin, month, month)) };
  }

  /**
   * What the IFFs marked filed for the quarter starting `from` held: their B2B invoices (the same
   * selection buildIff makes) and CDNR credit notes. Monthly filers have none.
   */
  private async furnishedInIff(gstin: string, from: string, to: string) {
    const { gstFilingFrequency } = await this.settings.ensureBusinessSettings();
    const invoiceNos = new Set<string>();
    const returnNos = new Set<string>();
    const months: string[] = [];
    if (gstFilingFrequency !== 'QUARTERLY') return { invoiceNos, returnNos, months };
    const firstTwo = monthsBetween(from, to).slice(0, 2);
    const filed = await this.prisma.gstFiling.findMany({ where: { gstin, returnType: 'IFF', period: { in: firstTwo } }, select: { period: true } });
    for (const { period } of filed.sort((a, b) => a.period.localeCompare(b.period))) {
      const month = await this.loadPeriod(gstin, period, period);
      iffInvoiceSelection(month.invoices).included.forEach((no) => invoiceNos.add(no));
      cdnrReturnNos(month.returns).forEach((no) => returnNos.add(no));
      months.push(period);
    }
    return { invoiceNos, returnNos, months };
  }

  /** The sales side of GSTR-3B for the same periods, from the same figures as GSTR-1. */
  async gstr3b(gstin: string, from: string, to: string) {
    assertMonthOrQuarter(from, to);
    const [period, itc] = await Promise.all([this.loadPeriod(gstin, from, to), this.purchaseItc(gstin, from, to)]);
    return { gstin, from, to, ...buildGstr3b(buildGstr1(period), itc) };
  }

  /**
   * Input tax credit from purchases bought under `gstin` in the months from-to: those it counts
   * for (a registered supplier, a regular taxpayer), by the supplier's invoice date when entered,
   * else the day the goods were received.
   */
  private async purchaseItc(gstin: string, from: string, to: string) {
    const start = parseMonth(from);
    const end = parseMonth(to);
    const { timezone } = await this.settings.ensureBusinessSettings();
    const firstDay = `${start.year}-${String(start.month).padStart(2, '0')}-01`;
    const next = end.month === 12 ? { year: end.year + 1, month: 1 } : { year: end.year, month: end.month + 1 };
    const afterLastDay = `${next.year}-${String(next.month).padStart(2, '0')}-01`;
    const received = { gte: startOfLocalDay(start.year, start.month, 1, timezone), lt: startOfLocalDay(next.year, next.month, 1, timezone) };
    const where = {
      buyerGstin: gstin,
      itcEligible: true,
      OR: [{ supplierInvoiceDate: { gte: firstDay, lt: afterLastDay } }, { supplierInvoiceDate: null, createdAt: received }]
    };
    // Goods sent back in the period take their GST off again (the supplier's credit note).
    const [totals, returned] = await Promise.all([
      this.prisma.purchase.aggregate({ where, _count: true, _sum: { igstTotal: true, cgstTotal: true, sgstTotal: true, totalCost: true } }),
      this.prisma.purchaseReturn.aggregate({
        where: { itcReversed: true, purchase: { buyerGstin: gstin }, createdAt: received },
        _count: true,
        _sum: { igstTotal: true, cgstTotal: true, sgstTotal: true }
      })
    ]);
    const net = (bought: unknown, sentBack: unknown) => round2(num(bought) - num(sentBack));
    return {
      purchases: totals._count,
      purchaseReturns: returned._count,
      igst: net(totals._sum.igstTotal, returned._sum.igstTotal),
      cgst: net(totals._sum.cgstTotal, returned._sum.cgstTotal),
      sgst: net(totals._sum.sgstTotal, returned._sum.sgstTotal),
      /** For GSTR-9: claimed and reversed apart, and the purchases' taxable value. */
      year: {
        purchases: totals._count,
        taxable: num(totals._sum.totalCost),
        claimed: { iamt: round2(num(totals._sum.igstTotal)), camt: round2(num(totals._sum.cgstTotal)), samt: round2(num(totals._sum.sgstTotal)) },
        purchaseReturns: returned._count,
        reversed: { iamt: round2(num(returned._sum.igstTotal)), camt: round2(num(returned._sum.cgstTotal)), samt: round2(num(returned._sum.sgstTotal)) }
      } satisfies YearItc,
      where
    };
  }

  /**
   * A GSTR-9 working report for a GSTIN's financial year (April to March): the year's outward
   * supplies and ITC from the same figures as GSTR-1 and GSTR-3B, the HSN summaries, and each
   * month for reconciling. Tax paid comes from the GSTR-3Bs as filed.
   */
  async gstr9(gstin: string, fy: number) {
    const from = `${fy}-04`;
    const to = `${fy + 1}-03`;
    const { timezone } = await this.settings.ensureBusinessSettings();
    const now = localDate(new Date(), timezone);
    if (fy > financialYearStart(now.year, now.month)) throw new BadRequestException('Choose a financial year that has started');
    const months = monthsBetween(from, to);
    const [yearPeriod, itc, aggregateTurnover, monthly] = await Promise.all([
      this.loadPeriod(gstin, from, to),
      this.purchaseItc(gstin, from, to),
      this.turnoverForYear(fy),
      Promise.all(
        months.map(async (month) => {
          const [period, monthItc] = await Promise.all([this.loadPeriod(gstin, month, month), this.purchaseItc(gstin, month, month)]);
          return { month, gstr1: buildGstr1(period), itc: monthItc.year };
        })
      )
    ]);
    const lines = await this.prisma.purchaseLine.findMany({
      where: { purchase: itc.where },
      select: { qty: true, amount: true, taxRate: true, igstAmount: true, cgstAmount: true, sgstAmount: true, item: { select: { name: true, hsnCode: true, uqc: true } } }
    });
    const inward: InwardLine[] = lines.map((line) => ({
      hsnCode: line.item.hsnCode,
      uqc: line.item.uqc,
      itemName: line.item.name,
      taxRate: num(line.taxRate),
      qty: num(line.qty),
      taxable: num(line.amount),
      igst: num(line.igstAmount),
      cgst: num(line.cgstAmount),
      sgst: num(line.sgstAmount)
    }));
    const built = buildGstr9({ gstin, fy, year: buildGstr1(yearPeriod), months: monthly, itc: itc.year, inward, aggregateTurnover });
    if (fy === financialYearStart(now.year, now.month)) {
      built.problems.unshift({ severity: 'warning', message: `The financial year isn't over yet: these are the figures up to today. GSTR-9 is filed after 31 March ${fy + 1}.` });
    }
    return { from, to, ...built };
  }

  /** CMP-08: a composition taxpayer's quarter. */
  async cmp08(gstin: string, from: string, to: string) {
    if (periodKind(from, to) !== 'quarter') {
      throw new BadRequestException('CMP-08 is for a quarter: April-June, July-September, October-December or January-March');
    }
    const start = parseMonth(from);
    return { gstin, from, to, ...(await this.composition(gstin, from, to, financialYearStart(start.year, start.month))) };
  }

  /** GSTR-4: a composition taxpayer's financial year (April to March), quarter by quarter. */
  async gstr4(gstin: string, fy: number) {
    const from = `${fy}-04`;
    const to = `${fy + 1}-03`;
    const { timezone } = await this.settings.ensureBusinessSettings();
    const quarterOf = (at: Date) => Math.floor(((localDate(at, timezone).month + 8) % 12) / 3) + 1;
    return { gstin, fy, ...(await this.composition(gstin, from, to, fy, quarterOf)) };
  }

  private async composition(gstin: string, from: string, to: string, fy: number, quarterOf?: (at: Date) => number) {
    const [period, yearTurnover, current] = await Promise.all([
      this.loadPeriod(gstin, from, to),
      this.turnoverForYear(fy),
      this.settings.taxpayerTypeAt(new Date())
    ]);
    return buildComposition({ ...period, yearTurnover, currentCategory: current.compositionCategory, quarterOf });
  }

  /** The business's turnover (taxable value, all GSTINs) in a financial year, net of returns. */
  private async turnoverForYear(fy: number) {
    const { timezone } = await this.settings.ensureBusinessSettings();
    const range = { gte: startOfLocalDay(fy, 4, 1, timezone), lt: startOfLocalDay(fy + 1, 4, 1, timezone) };
    const [sold, returned] = await Promise.all([
      this.prisma.saleInvoiceLine.aggregate({
        _sum: { taxableAmount: true },
        where: { invoice: { createdAt: range, status: { not: InvoiceStatus.CANCELLED } } }
      }),
      this.prisma.returnInvoiceLine.aggregate({ _sum: { taxableAmount: true }, where: { returnInvoice: { createdAt: range } } })
    ]);
    return num(sold._sum.taxableAmount) - num(returned._sum.taxableAmount);
  }

  /** A GSTIN's invoices and returns for a month or quarter, as the return builders take them. */
  private async loadPeriod(gstin: string, from: string, to: string) {
    const start = parseMonth(from);
    const end = parseMonth(to);

    const { timezone } = await this.settings.ensureBusinessSettings();
    const periodStart = startOfLocalDay(start.year, start.month, 1, timezone);
    const periodEnd = startOfLocalDay(end.year, end.month + 1, 1, timezone);
    const inPeriod = { gte: periodStart, lt: periodEnd };

    const [invoices, invoicesWithoutGstin, returns] = await Promise.all([
      this.prisma.saleInvoice.findMany({ where: { sellerGstin: gstin, createdAt: inPeriod }, select: invoiceSelect, orderBy: { createdAt: 'asc' } }),
      // Sales with no GSTIN that could be this GSTIN's: made in its state, or at a branch with no state.
      this.prisma.saleInvoice.count({
        where: { sellerGstin: null, createdAt: inPeriod, OR: [{ sellerStateCode: gstin.slice(0, 2) }, { sellerStateCode: null }] }
      }),
      this.prisma.returnInvoice.findMany({
        where: { saleInvoice: { sellerGstin: gstin }, createdAt: inPeriod },
        orderBy: { createdAt: 'asc' },
        select: {
          returnNo: true,
          documentSeries: true,
          createdAt: true,
          totalAmount: true,
          saleInvoice: { select: invoiceSelect },
          lines: {
            select: {
              saleLineId: true,
              qty: true,
              taxableAmount: true,
              cgstAmount: true,
              sgstAmount: true,
              igstAmount: true
            }
          }
        }
      })
    ]);

    return {
      gstin,
      fp: `${String(end.month).padStart(2, '0')}${end.year}`,
      timeZone: timezone,
      invoicesWithoutGstin,
      invoices: invoices.map((row) => toInvoice(row as InvoiceRow)),
      returns: returns.map((ret) => {
        const invoiceRow = ret.saleInvoice as InvoiceRow;
        const saleLines = new Map(invoiceRow.lines.map((line) => [line.id, toLine(line)]));
        return {
          returnNo: ret.returnNo,
          documentSeries: ret.documentSeries,
          createdAt: ret.createdAt,
          totalAmount: num(ret.totalAmount),
          invoice: toInvoice(invoiceRow),
          lines: ret.lines.map((line) => ({
            saleLine: saleLines.get(line.saleLineId)!,
            qty: num(line.qty),
            taxable: num(line.taxableAmount),
            cgst: num(line.cgstAmount),
            sgst: num(line.sgstAmount),
            igst: num(line.igstAmount)
          }))
        };
      })
    };
  }
}
