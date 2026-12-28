import { useQuery } from "@tanstack/react-query";
import { financialYearLabel } from "@pos/contracts";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { Problems, ReportStatus, Table } from "./shared";

type Cell = string | number;
type Section = { title: string; headers: string[]; rows: Cell[][]; empty: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

/** Saves the report's sections as one CSV (BOM, quoted cells, formulas defused), a blank line between sections. */
function downloadCsv(name: string, sections: Section[]) {
  const cell = (value: Cell) => {
    const text = String(value);
    const safe = typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = sections.flatMap((section) => [[section.title], section.headers, ...section.rows, []]);
  const csv = "\uFEFF" + lines.map((row) => row.map(cell).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

/**
 * GSTR-9 working report: the year's outward supplies, ITC and HSN summaries from the figures
 * recorded here, for the accountant preparing the annual return. Tax paid comes from the
 * GSTR-3Bs as filed, and ITC must be checked against GSTR-2B.
 */
export function Gstr9View({ gstin, fy }: { gstin: string; fy: number }) {
  const report = useQuery({
    queryKey: ["gstr9", gstin, fy],
    enabled: !!gstin,
    retry: false,
    queryFn: async () => {
      const res = await api.gst.gstr9({ query: { gstin, fy }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to prepare the GSTR-9 report"));
      return res.body;
    },
  });
  const data = report.data;

  const taxRow = (label: string, row: { txval: number; iamt: number; camt: number; samt: number }): Cell[] => [label, row.txval, row.iamt, row.camt, row.samt];
  const itcRow = (label: string, row: { iamt: number; camt: number; samt: number }): Cell[] => [label, row.iamt, row.camt, row.samt];
  const hsnRows = (rows: NonNullable<typeof data>["hsnOutward"]) => rows.map((r) => [r.hsn_sc, r.desc, r.uqc, String(r.qty), String(r.rt), r.txval, r.iamt, r.camt, r.samt]);
  const sections: Section[] = data
    ? [
        {
          title: "Table 4: outward supplies on which tax is payable",
          headers: ["", "Taxable value", "IGST", "CGST", "SGST"],
          rows: [
            taxRow("4A Supplies to unregistered persons (B2C)", data.table4.b2c),
            taxRow("4B Supplies to registered persons (B2B)", data.table4.b2b),
            taxRow("4I Credit notes issued (B2B and B2C large)", data.table4.creditNotes),
            taxRow("4N Net supplies", data.table4.net),
          ],
          empty: "None.",
        },
        {
          title: "Table 5: outward supplies on which no tax is payable",
          headers: ["", "Value"],
          rows: [
            ["5D Exempted", data.table5.exempt],
            ["5E Nil rated", data.table5.nil],
            ["5F Non-GST supply", data.table5.nonGst],
            ["5M Total (net of credit notes)", data.table5.total],
            ["5N Turnover (4N + 5M)", data.table5.turnover],
          ],
          empty: "None.",
        },
        {
          title: "Tables 6, 7 and 9: input tax credit and tax payable",
          headers: ["", "IGST", "CGST", "SGST"],
          rows: [
            itcRow(`6B ITC on ${data.table6.purchases} purchase(s) recorded here (taxable ₹${data.table6.taxable.toFixed(2)})`, data.table6.itc),
            itcRow(`7H Reversed on ${data.table7.purchaseReturns} return(s) to suppliers`, data.table7.reversed),
            itcRow("Net ITC", data.netItc),
            itcRow("9 Tax payable on 4N (tax paid: from your filed GSTR-3Bs)", data.taxPayable),
          ],
          empty: "None.",
        },
        {
          title: "Table 17: HSN summary of outward supplies",
          headers: ["HSN", "Description", "UQC", "Quantity", "Rate %", "Taxable value", "IGST", "CGST", "SGST"],
          rows: hsnRows(data.hsnOutward),
          empty: "None.",
        },
        {
          title: "Table 18: HSN summary of inward supplies (purchases)",
          headers: ["HSN", "Description", "UQC", "Quantity", "Rate %", "Taxable value", "IGST", "CGST", "SGST"],
          rows: hsnRows(data.hsnInward),
          empty: "None.",
        },
        {
          title: "Month by month (to reconcile with the GSTR-1 and GSTR-3B filed)",
          headers: ["Month", "Net taxable value", "Tax", "Credit notes", "Exempt, nil, non-GST", "Net ITC"],
          rows: data.months.map((m) => [monthLabel(m.month), m.taxable, m.tax, m.creditNotes, m.exempt, m.itc]),
          empty: "None.",
        },
      ]
    : [];

  return (
    <>
      <div className="card p-5">
        <p className="text-sm text-slate-600">
          A working report for the annual return of {financialYearLabel(fy)}, from the sales, credit notes and purchases recorded
          here. It is not the return: take tax paid from the GSTR-3Bs you filed, check ITC against GSTR-2B, and add any
          amendments made on the portal.
        </p>
        <div className="mt-3">
          <ReportStatus isFetching={report.isFetching} error={report.error} />
        </div>
        {data ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="btn-primary" type="button" onClick={() => downloadCsv(`GSTR9_working_${data.gstin}_${data.fy}-${String((data.fy + 1) % 100).padStart(2, "0")}.csv`, sections)}>
              Download CSV
            </button>
            <button className="btn-secondary" type="button" onClick={() => window.print()}>
              Print
            </button>
            <p className="text-sm text-slate-600">
              Turnover {financialYearLabel(fy)}: ₹{data.aggregateTurnover.toLocaleString("en-IN")} (all GSTINs)
            </p>
          </div>
        ) : null}
      </div>

      <Problems problems={data?.problems ?? []} />

      {data ? (
        <div id="printable-gstr9" className="grid gap-4">
          <style>{`
            @media print {
              @page { size: A4; margin: 12mm; }
              body * { visibility: hidden !important; }
              #printable-gstr9, #printable-gstr9 * { visibility: visible !important; }
              #printable-gstr9 { position: absolute; inset: 0; font-size: 10px; }
              #printable-gstr9 .print-only { display: block !important; }
            }
          `}</style>
          <div className="print-only hidden">
            <p className="text-base font-semibold">GSTR-9 working report · {financialYearLabel(fy)}</p>
            <p>GSTIN {data.gstin}. Not the return: tax paid from the GSTR-3Bs filed.</p>
          </div>
          {sections.map((section) => (
            <Table key={section.title} title={section.title} headers={section.headers} rows={section.rows} empty={section.empty} />
          ))}
        </div>
      ) : null}
    </>
  );
}
