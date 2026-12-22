import { describe, expect, it } from "vitest";
import { financialYear, financialYearOf, lastDays, periodQuery, recentFinancialYears } from "./period";

describe("financial years", () => {
  it("run April to March", () => {
    expect(financialYearOf("2026-03-31")).toBe(2025);
    expect(financialYearOf("2026-04-01")).toBe(2026);
    expect(financialYear(2025)).toEqual({ label: "FY 2025-26", from: "2025-04-01", to: "2026-03-31" });
    expect(financialYear(2099).label).toBe("FY 2099-00");
  });
  it("list this year first", () => {
    expect(recentFinancialYears(3, "2026-12-21").map((year) => year.label)).toEqual(["FY 2026-27", "FY 2025-26", "FY 2024-25"]);
  });
  it("leave an open end out of the query", () => {
    expect(periodQuery({ from: "2026-04-01" })).toEqual({ from: "2026-04-01" });
    expect(periodQuery({})).toEqual({});
  });
});

describe("the last days", () => {
  it("count today", () => {
    expect(lastDays(90, "2026-12-22")).toEqual({ from: "2026-09-24" });
    expect(lastDays(1, "2026-03-01")).toEqual({ from: "2026-03-01" });
  });
});
