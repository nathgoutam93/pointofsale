/** A span of days (YYYY-MM-DD, both ends included); an end left out is open. */
export type Period = { from?: string; to?: string };

const pad = (value: number) => String(value).padStart(2, "0");

/** Today's calendar date on this device. */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The year an Indian financial year (April to March) holding `date` starts in. */
export function financialYearOf(date: string) {
  const [year, month] = date.split("-").map(Number);
  return month >= 4 ? year : year - 1;
}

/** FY 2025-26: 1 April 2025 to 31 March 2026. */
export function financialYear(startYear: number): Period & { label: string } {
  return { label: `FY ${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`, from: `${startYear}-04-01`, to: `${startYear + 1}-03-31` };
}

/** This financial year and the `count - 1` before it, newest first. */
export function recentFinancialYears(count = 6, today = todayIso()) {
  const current = financialYearOf(today);
  return Array.from({ length: count }, (_, index) => financialYear(current - index));
}

/** The period's query parameters, leaving out an open end. */
export function periodQuery(period: Period): Period {
  return { ...(period.from ? { from: period.from } : {}), ...(period.to ? { to: period.to } : {}) };
}

/** "1 Apr 2025 – 31 Mar 2026", "From 1 Apr 2025", "All dates". */
export function periodLabel(period: Period) {
  const day = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (period.from && period.to) return `${day(period.from)} – ${day(period.to)}`;
  if (period.from) return `From ${day(period.from)}`;
  if (period.to) return `Up to ${day(period.to)}`;
  return "All dates";
}

/** The last `days` days, today included: { from } with an open end. */
export function lastDays(days: number, today = todayIso()): Period {
  const [year, month, day] = today.split("-").map(Number);
  const start = new Date(year, month - 1, day - (days - 1));
  return { from: todayIso(start) };
}
