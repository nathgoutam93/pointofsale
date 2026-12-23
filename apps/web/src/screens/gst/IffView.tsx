import { useQuery } from "@tanstack/react-query";
import { gstStateLabel } from "@pos/contracts";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { FilingStatus } from "./Gstr1View";
import { amount, downloadJson, Problems, ReportStatus, Table } from "./shared";

/**
 * IFF for quarterly (QRMP) filers: a quarter's first or second month, its B2B invoices (up to
 * ₹50 lakh) and their credit notes, to upload so registered buyers get their credit early. Once
 * marked filed, the quarter's GSTR-1 leaves these out.
 */
export function IffView({ gstin, month }: { gstin: string; month: string }) {
  const report = useQuery({
    queryKey: ["iff", gstin, month],
    enabled: !!gstin && /^\d{4}-\d{2}$/.test(month),
    retry: false,
    queryFn: async () => {
      const res = await api.gst.iff({ query: { gstin, month }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to prepare the IFF"));
      return res.body;
    },
  });
  const data = report.data;
  const errors = data?.problems.filter((p) => p.severity === "error") ?? [];

  return (
    <>
      <div className="card p-5">
        <p className="text-sm text-slate-600">
          Invoice Furnishing Facility: B2B invoices of the quarter's first or second month and their credit notes, up to ₹50
          lakh of invoices a month. Download the JSON and upload it under IFF on the GST portal. B2C sales go in the
          quarter's GSTR-1.
        </p>
        <div className="mt-3">
          <ReportStatus isFetching={report.isFetching} error={report.error} />
        </div>
        {data ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              className="btn-primary"
              onClick={() => downloadJson(data.json, `IFF_${data.gstin}_${String(data.json.fp ?? "")}.json`)}
              disabled={errors.length > 0 || data.summary.b2b.length + data.summary.cdnr.length === 0}
            >
              Download IFF JSON
            </button>
            <p className="text-sm text-slate-600">
              {data.summary.b2b.length} invoices worth ₹{amount(data.summary.invoiceValue)} of ₹{amount(data.summary.limit)},{" "}
              {data.summary.cdnr.length} credit notes
              {errors.length > 0 ? " · fix the errors below to download" : ""}
            </p>
          </div>
        ) : null}
        {data ? <FilingStatus gstin={gstin} period={{ from: month, to: month }} returnType="IFF" /> : null}
      </div>

      <Problems problems={data?.problems ?? []} />

      {data ? (
        <div className="grid gap-4">
          <Table
            title="B2B: invoices to registered buyers"
            headers={["Buyer GSTIN", "Invoice", "Date", "Place of supply", "Invoice value"]}
            rows={data.summary.b2b.map((r) => [r.ctin, r.inum, r.idt, gstStateLabel(r.pos), r.val])}
            empty="No invoices to registered buyers this month: there is no IFF to file."
          />
          <Table
            title="Credit notes to registered buyers (CDNR)"
            headers={["Buyer GSTIN", "Credit note", "Date", "Place of supply", "Value"]}
            rows={data.summary.cdnr.map((r) => [r.ctin, r.nt_num, r.nt_dt, gstStateLabel(r.pos), r.val])}
            empty="None."
          />
        </div>
      ) : null}
    </>
  );
}
