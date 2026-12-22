import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { gstStateLabel } from "@pos/contracts";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { saveAnswer } from "../../lib/download";
import { downloadJson, Problems, ReportStatus, Table, type GstPeriod } from "./shared";

/** GSTR-1: a preview of every section, what to fix, and the JSON file to upload. */
export function Gstr1View({ gstin, period }: { gstin: string; period: GstPeriod }) {
  const report = useQuery({
    queryKey: ["gstr1", gstin, period.from, period.to],
    enabled: !!gstin && /^\d{4}-\d{2}$/.test(period.from),
    queryFn: async () => {
      const res = await api.gst.gstr1({ query: { gstin, ...period }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to prepare GSTR-1"));
      return res.body;
    },
  });

  const data = report.data;
  const errors = data?.problems.filter((p) => p.severity === "error") ?? [];

  const download = () => {
    if (data) downloadJson(data.json, `GSTR1_${data.gstin}_${String(data.json.fp ?? "")}.json`);
  };
  // The same return as one CSV per section, for importing into the GST Offline Tool.
  const offline = useMutation({
    mutationFn: () =>
      saveAnswer(`/gst/gstr1-offline.zip?${new URLSearchParams({ gstin, from: period.from, to: period.to })}`, `GSTR1_offline_${gstin}.zip`),
  });

  return (
    <>
      <div className="card p-5">
        <p className="text-sm text-slate-600">
          Outward supplies. Fix any errors, then download the JSON and upload it on the GST portal. Import it into the GST
          offline tool first to check it. The Offline Tool CSVs hold the same figures, one file per section, for
          accountants who prepare the return there.
        </p>
        <div className="mt-3">
          <ReportStatus isFetching={report.isFetching} error={report.error} />
        </div>
        {data ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              className="btn-primary"
              onClick={download}
              disabled={errors.length > 0}
            >
              Download GSTR-1 JSON
            </button>
            <button className="btn-secondary" type="button" onClick={() => offline.mutate()} disabled={errors.length > 0 || offline.isPending}>
              {offline.isPending ? "Preparing…" : "Offline Tool CSVs (zip)"}
            </button>
            <p className="text-sm text-slate-600">
              {data.summary.invoices} invoices, {data.summary.cancelledInvoices} cancelled, {data.summary.creditNotes} credit notes
              {errors.length > 0 ? " · fix the errors below to download" : ""}
            </p>
          </div>
        ) : null}
        {offline.error ? <p className="mt-2 text-sm text-red-600">{offline.error.message}</p> : null}
        <FilingStatus gstin={gstin} period={period} />
      </div>

      <Problems problems={data?.problems ?? []} />

      {data ? (
        <div className="grid gap-4">
          <Table
            title="B2B: invoices to registered buyers"
            headers={["Buyer GSTIN", "Invoice", "Date", "Place of supply", "Invoice value"]}
            rows={data.summary.b2b.map((r) => [r.ctin, r.inum, r.idt, gstStateLabel(r.pos), r.val])}
            empty="None. Customers with a GSTIN are registered buyers; their sales are listed here."
          />
          <Table
            title="Credit notes to registered buyers (CDNR)"
            headers={["Buyer GSTIN", "Credit note", "Date", "Place of supply", "Value"]}
            rows={data.summary.cdnr.map((r) => [r.ctin, r.nt_num, r.nt_dt, gstStateLabel(r.pos), r.val])}
            empty="None."
          />
          <Table
            title="B2C small (B2CS), net of returns"
            headers={["Supply", "Place of supply", "Rate %", "Taxable value", "IGST", "CGST", "SGST"]}
            rows={data.summary.b2cs.map((r) => [r.sply_ty === "INTER" ? "Inter-state" : "Intra-state", gstStateLabel(r.pos), String(r.rt), r.txval, r.iamt, r.camt, r.samt])}
            empty="No B2C small sales in this period."
          />
          <Table
            title="B2C large (B2CL): inter-state invoices above ₹1,00,000"
            headers={["Invoice", "Date", "Place of supply", "Invoice value"]}
            rows={data.summary.b2cl.map((r) => [r.inum, r.idt, gstStateLabel(r.pos), r.val])}
            empty="None."
          />
          <Table
            title="Credit notes for B2CL invoices (CDNUR)"
            headers={["Credit note", "Date", "Place of supply", "Value"]}
            rows={data.summary.cdnur.map((r) => [r.nt_num, r.nt_dt, gstStateLabel(r.pos), r.val])}
            empty="None. Credit notes on other sales are netted into B2CS and nil figures above."
          />
          <Table
            title="Nil rated, exempt and non-GST"
            headers={["Supply", "Nil rated", "Exempt", "Non-GST"]}
            rows={data.summary.nil.map((r) => [
              `${r.sply_ty.startsWith("INTRB") ? "Inter-state" : "Intra-state"}, ${r.sply_ty.endsWith("B2B") ? "registered" : "unregistered"}`,
              r.nil_amt,
              r.expt_amt,
              r.ngsup_amt,
            ])}
            empty="None."
          />
          <Table
            title="HSN summary"
            headers={["Buyers", "HSN", "Description", "UQC", "Quantity", "Rate %", "Taxable value", "IGST", "CGST", "SGST"]}
            rows={data.summary.hsn.map((r) => [
              (r as { typ?: string }).typ === "B2B" ? "Registered" : "Unregistered",
              r.hsn_sc,
              r.desc,
              r.uqc,
              String(r.qty),
              String(r.rt),
              r.txval,
              r.iamt,
              r.camt,
              r.samt,
            ])}
            empty="None."
          />
          <Table
            title="Documents issued"
            headers={["Type", "From", "To", "Total", "Cancelled", "Net issued"]}
            rows={[
              ...data.summary.documents.invoices.map((d) => ["Invoices", d.from, d.to, String(d.totnum), String(d.cancel), String(d.net_issue)]),
              ...data.summary.documents.creditNotes.map((d) => ["Credit notes", d.from, d.to, String(d.totnum), String(d.cancel), String(d.net_issue)]),
            ]}
            empty="None."
          />
        </div>
      ) : null}
    </>
  );
}

/** Each month of the period from..to (YYYY-MM). */
function monthsOf(period: GstPeriod) {
  const months: string[] = [];
  let [year, month] = period.from.split("-").map(Number);
  const [toYear, toMonth] = period.to.split("-").map(Number);
  while ((year < toYear || (year === toYear && month <= toMonth)) && months.length < 12) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
  return months;
}

/**
 * Whether the period's GSTR-1 (or a month's IFF) is marked filed. Once it is, its bills (an
 * IFF's B2B bills) can't be cancelled, only credited, and the quarter's GSTR-1 leaves out what
 * an IFF held; marking it is how the software knows (it can't see the portal).
 */
export function FilingStatus({ gstin, period, returnType = "GSTR1" }: { gstin: string; period: GstPeriod; returnType?: "GSTR1" | "IFF" }) {
  const label = returnType === "IFF" ? "IFF" : "GSTR-1";
  const queryClient = useQueryClient();
  const filings = useQuery({
    queryKey: ["gst-filings", gstin],
    enabled: !!gstin,
    queryFn: async () => {
      const res = await api.gst.filings({ query: { gstin }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error("Failed to load which months are filed");
      return res.body;
    },
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["gst-filings", gstin] });
    void queryClient.invalidateQueries({ queryKey: ["sales-cancellation"] });
    void queryClient.invalidateQueries({ queryKey: ["gstr1"] });
  };
  const mark = useMutation({
    mutationFn: async () => {
      const res = await api.gst.markFiled({ body: { gstin, ...period, returnType }, extraHeaders: authHeaders() });
      if (res.status !== 201) throw new Error(apiErrorMessage(res.body, "Failed to mark it filed"));
    },
    onSuccess: refresh,
  });
  const unmark = useMutation({
    mutationFn: async (month: string) => {
      const res = await api.gst.unmarkFiled({ body: { gstin, period: month, returnType }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to undo it"));
    },
    onSuccess: refresh,
  });
  const months = monthsOf(period);
  const filedBy = new Map((filings.data ?? []).filter((row) => row.returnType === returnType).map((row) => [row.period, row]));
  const allFiled = months.length > 0 && months.every((month) => filedBy.has(month));
  const error = (mark.error ?? unmark.error) as Error | null;

  return (
    <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm" data-testid="gstr1-filing">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-slate-700">Filed on the portal?</p>
        {!allFiled ? (
          <button
            type="button"
            className="btn-secondary"
            disabled={mark.isPending}
            onClick={() => {
              if (window.confirm(`Mark this ${label} as filed? Its ${returnType === "IFF" ? "B2B " : ""}bills can then no longer be cancelled, only credited with a credit note.`)) mark.mutate();
            }}
          >
            Mark as Filed
          </button>
        ) : null}
      </div>
      <ul className="mt-2 space-y-1 text-slate-600">
        {months.map((month) => {
          const filed = filedBy.get(month);
          return (
            <li key={month} className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{month}</span>
              {filed ? (
                <>
                  <span className="text-emerald-700">
                    Filed · marked by {filed.filedByName} on {new Date(filed.filedAt).toLocaleDateString("en-IN")}
                  </span>
                  <button
                    type="button"
                    className="text-xs font-medium text-brand-700 hover:underline"
                    disabled={unmark.isPending}
                    onClick={() => {
                      if (window.confirm(`Undo marking ${month} as filed? Its bills can be cancelled again.`)) unmark.mutate(month);
                    }}
                  >
                    Undo
                  </button>
                </>
              ) : (
                <span>Not marked filed: admins can still cancel its {returnType === "IFF" ? "B2B " : ""}bills.</span>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p className="mt-2 text-rose-700" role="alert">
          {error.message}
        </p>
      ) : null}
    </div>
  );
}
