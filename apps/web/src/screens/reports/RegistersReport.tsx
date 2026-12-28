import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { RegisterKind } from "@pos/contracts";
import { PeriodPicker } from "../../components/PeriodPicker";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { saveAnswer } from "../../lib/download";
import { financialYear, financialYearOf, periodLabel, todayIso, type Period } from "../../lib/period";

const KINDS: Array<{ kind: RegisterKind; label: string }> = [
  { kind: "sales", label: "Sales Register" },
  { kind: "purchases", label: "Purchase Register" },
  { kind: "credit-notes", label: "Credit Note Register" },
  { kind: "debit-notes", label: "Debit Note Register" },
];

const money = (value: string | number | null) => (typeof value === "number" ? value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : (value ?? ""));

/**
 * The four registers an accountant asks for (sales, purchases, credit notes, debit notes) for a
 * financial year or any dates: one row per document with the tax split, the other party's GSTIN
 * and its status, as a table to print or a CSV. Cancelled invoices are listed but not totalled.
 */
export function RegistersReport({ branchId, branchLabel }: { branchId: string | null; branchLabel: string }) {
  const [kind, setKind] = useState<RegisterKind>("sales");
  const thisYear = financialYear(financialYearOf(todayIso()));
  const [period, setPeriod] = useState<Period>({ from: thisYear.from, to: thisYear.to });
  const ready = Boolean(period.from && period.to && period.from <= period.to);
  const query = { from: period.from ?? "", to: period.to ?? "", ...(branchId ? { branchId } : {}) };
  const title = KINDS.find((entry) => entry.kind === kind)!.label;

  const register = useQuery({
    queryKey: ["register", kind, branchId, period.from, period.to],
    enabled: ready,
    queryFn: async () => {
      const res = await api.reports.register({ params: { kind }, query, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to load the register"));
      return res.body;
    },
  });
  const download = useMutation({
    mutationFn: () => saveAnswer(`/exports/registers/${kind}.csv?${new URLSearchParams(query)}`, `${kind}-register.csv`),
  });
  const data = register.data;

  return (
    <div className="card overflow-hidden" data-tour="reports-registers">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 p-5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Registers</h3>
          <p className="mt-0.5 text-xs text-slate-500">One row per document with the tax split, for your accountant. {branchLabel}.</p>
        </div>
        <div className="flex flex-wrap items-start gap-2 text-sm">
          <select className="field w-56" aria-label="Register" value={kind} onChange={(event) => setKind(event.target.value as RegisterKind)}>
            {KINDS.map((entry) => (
              <option key={entry.kind} value={entry.kind}>
                {entry.label}
              </option>
            ))}
          </select>
          <PeriodPicker className="w-64" label="Register period" allowAll={false} value={period} onChange={setPeriod} />
          <button type="button" className="btn-secondary" disabled={!data || download.isPending} onClick={() => download.mutate()}>
            {download.isPending ? "Preparing…" : "Download CSV"}
          </button>
          <button type="button" className="btn-secondary" disabled={!data} onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>
      {download.error ? <p className="px-5 pt-3 text-sm text-red-700">{(download.error as Error).message}</p> : null}
      {!ready ? <p className="p-5 text-sm text-slate-500">Choose a period: the start on or before the end.</p> : null}
      {register.isLoading && ready ? <p className="p-5 text-sm text-slate-500">Loading…</p> : null}
      {register.error ? <p className="p-5 text-sm text-red-700">{(register.error as Error).message}</p> : null}
      {data ? (
        <div id="printable-register" className="overflow-x-auto">
          <style>{`
            @media print {
              @page { size: A4 landscape; margin: 10mm; }
              body * { visibility: hidden !important; }
              #printable-register, #printable-register * { visibility: visible !important; }
              #printable-register { position: absolute; inset: 0; overflow: visible; font-size: 9px; }
              #printable-register .print-only { display: block !important; }
            }
          `}</style>
          <div className="print-only hidden p-2">
            <p className="text-base font-semibold">{title}</p>
            <p>
              {periodLabel(period)} · {branchLabel}
            </p>
          </div>
          {data.rows.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">Nothing in {periodLabel(period)}.</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-left text-slate-500">
                <tr>
                  {data.columns.map((column) => (
                    <th key={column.label} className={`whitespace-nowrap px-3 py-2 font-medium ${column.money ? "text-right" : ""}`}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.rows.map((row, index) => (
                  <tr key={index} className={row.includes("Cancelled") ? "text-slate-400 line-through" : ""}>
                    {row.map((cell, at) => (
                      <td key={at} className={`whitespace-nowrap px-3 py-1.5 ${data.columns[at]?.money ? "text-right tabular-nums" : ""}`}>
                        {data.columns[at]?.money ? money(cell) : cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-slate-300 font-semibold">
                <tr>
                  {data.totals.map((cell, at) => (
                    <td key={at} className={`whitespace-nowrap px-3 py-2 ${data.columns[at]?.money ? "text-right tabular-nums" : ""}`}>
                      {data.columns[at]?.money ? money(cell) : cell}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          )}
          <p className="px-3 py-2 text-xs text-slate-500">
            {data.rows.length} document{data.rows.length === 1 ? "" : "s"}
            {kind === "sales" ? " · cancelled invoices are listed but left out of the totals" : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}
