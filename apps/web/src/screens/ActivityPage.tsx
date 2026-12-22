import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { PeriodPicker } from "../components/PeriodPicker";
import { api, apiErrorMessage, authHeaders } from "../lib/api";
import { lastDays, periodLabel, periodQuery, type Period } from "../lib/period";

/** What each kind of entry is called on the screen. */
const ACTIONS: Record<string, string> = {
  ITEM_CREATED: "Item added",
  ITEM_UPDATED: "Item changed",
  ITEM_PRICE_CHANGED: "Price or tax changed",
  ITEM_REMOVED: "Item removed",
  SALE_CANCELLED: "Bill cancelled",
  GSTR1_MARKED_FILED: "GSTR-1 marked filed",
  GSTR1_UNMARKED_FILED: "GSTR-1 unmarked as filed",
  RETURN_MADE: "Credit note",
  WALLET_ADJUSTED: "Wallet corrected",
  STOCK_ADJUSTED: "Stock adjusted",
  OFFLINE_BATCH_SHORT: "Offline sale past batch stock",
  OPENING_STOCK_CORRECTED: "Opening stock corrected",
  USER_CREATED: "Cashier added",
  USER_UPDATED: "Staff changed",
  USER_PERMISSIONS_CHANGED: "Permissions changed",
  BRANCH_ACCESS_GRANTED: "Branch access given",
  BRANCH_ACCESS_REVOKED: "Branch access removed",
  BUSINESS_SETTINGS_CHANGED: "Business settings",
  BRANCH_SETTINGS_CHANGED: "Branch settings",
  TAXPAYER_TYPE_CHANGED: "GST registration",
  REGISTER_CLOSED_FOR: "Register closed for someone",
  SUPPLIER_ADDED: "Supplier added",
  SUPPLIER_UPDATED: "Supplier changed",
  SUPPLIER_PAID: "Supplier paid",
  PURCHASE_RETURNED: "Purchase return (debit note)",
};

/** What the screen opens on; older entries are kept and found by date. */
const DEFAULT_DAYS = 90;

/**
 * Admins: who changed what (prices, cancellations, returns, staff, settings), newest first. The
 * last 90 days by default; nothing is ever deleted (GST Rule 56(8) wants a log of every change),
 * so older entries are a period choice away.
 */
export function ActivityPage() {
  const [action, setAction] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const recent = useMemo(() => ({ label: `Last ${DEFAULT_DAYS} days`, ...lastDays(DEFAULT_DAYS) }), []);
  const [period, setPeriod] = useState<Period>({ from: recent.from });

  const log = useInfiniteQuery({
    queryKey: ["audit", action, period.from ?? "", period.to ?? ""],
    initialPageParam: null as { before: string; beforeId: string } | null,
    queryFn: async ({ pageParam }) => {
      const res = await api.audit.list({
        query: { limit: 50, ...(action ? { action } : {}), ...periodQuery(period), ...(pageParam ?? {}) },
        extraHeaders: authHeaders(),
      });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Failed to load the activity"));
      return res.body;
    },
    getNextPageParam: (lastPage) => {
      const last = lastPage[lastPage.length - 1];
      return lastPage.length === 50 && last ? { before: last.createdAt, beforeId: last.id } : undefined;
    },
  });
  const isDefault = period.from === recent.from && !period.to;
  const entries = log.data?.pages.flat() ?? [];
  // Times in the business's time zone, as everywhere else.
  const business = useQuery({
    queryKey: ["business-settings"],
    queryFn: async () => {
      const res = await api.business.get({ extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error("Failed to load business settings");
      return res.body;
    },
  });
  const timeZone = business.data?.timezone;

  return (
    <section className="p-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900">Activity</h2>
            <p className="mt-1 text-sm text-slate-500">
              Who changed prices, cancelled bills, made returns, corrected stock or wallets, and changed staff or settings.
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-3" data-tour="activity-filter">
            <label className="w-64 text-xs text-slate-600">
              Show
              <select className="field mt-1" value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="">Everything</option>
                {Object.entries(ACTIONS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <div className="w-64 text-xs text-slate-600">
              When
              <PeriodPicker className="mt-1" label="When" presets={[recent]} value={period} onChange={setPeriod} />
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-500">
          {isDefault ? `Showing the last ${DEFAULT_DAYS} days. ` : period.from || period.to ? `Showing ${periodLabel(period)}. ` : "Showing every entry. "}
          Every entry is kept with your books: choose a financial year or dates under When to see older ones.
        </p>

        <div className="card divide-y divide-slate-100" data-tour="activity-log">
          {log.isLoading ? <p className="p-4 text-sm text-slate-500">Loading…</p> : null}
          {log.error ? <p className="p-4 text-sm text-rose-700">{(log.error as Error).message}</p> : null}
          {!log.isLoading && entries.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">{isDefault ? `Nothing recorded in the last ${DEFAULT_DAYS} days.` : "Nothing recorded in this period."}</p>
          ) : null}
          {entries.map((entry) => (
            <div key={entry.id} className="px-4 py-3 text-sm">
              <button type="button" className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === entry.id ? null : entry.id)}>
                <div className="min-w-0">
                  <p className="text-slate-900">{entry.summary}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    <span className="badge mr-2 bg-slate-100 text-slate-600">{ACTIONS[entry.action] ?? entry.action}</span>
                    {entry.userName} · {new Date(entry.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone })}
                  </p>
                </div>
                {entry.details ? <span className="text-xs text-brand-600">{open === entry.id ? "Hide" : "Details"}</span> : null}
              </button>
              {open === entry.id && entry.details ? (
                <pre className="mt-2 overflow-x-auto rounded-md bg-slate-50 p-3 text-xs text-slate-700">{JSON.stringify(entry.details, null, 2)}</pre>
              ) : null}
            </div>
          ))}
        </div>
        {log.hasNextPage ? (
          <button type="button" className="btn-secondary" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
            {log.isFetchingNextPage ? "Loading…" : "Older"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
