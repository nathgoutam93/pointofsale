import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { invoiceDue, type CustomerReceipt, type CustomerReceiptMode } from "@pos/contracts";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { useFallbackStatus } from "../../lib/fallback";
import { inr } from "../route-helpers";

const MODES: Array<{ value: CustomerReceiptMode; label: string; referenceLabel: string }> = [
  { value: "CASH", label: "Cash", referenceLabel: "Reference" },
  { value: "UPI", label: "UPI", referenceLabel: "UPI reference" },
  { value: "BANK_TRANSFER", label: "Bank transfer", referenceLabel: "UTR number" },
  { value: "CHEQUE", label: "Cheque", referenceLabel: "Cheque number" },
  { value: "CARD", label: "Card", referenceLabel: "Reference" },
];
const modeLabel = (mode: CustomerReceiptMode) => MODES.find((m) => m.value === mode)?.label ?? mode;

type OwedBill = { id: string; invoiceNo: string; createdAt: string; grandTotal: number | string; paidTotal: number | string; creditedTotal?: number | string | null };

/**
 * Money received from a customer against what they owe on credit (their khata): it pays their
 * unpaid bills oldest first, or only the bills picked, and anything over is kept as an advance
 * in their wallet. Also lists their receipts; admins can cancel one entered by mistake.
 */
export function ReceivePaymentPanel({
  customerId,
  customerName,
  branchId,
  canTakeCash,
  isAdmin,
  outstanding,
  owedBills,
  opening,
  timeZone,
}: {
  customerId: string;
  customerName: string;
  branchId: string;
  /** An open register at this branch: cash goes in its drawer. */
  canTakeCash: boolean;
  isAdmin: boolean;
  /** Owed across all their unpaid bills (every branch). */
  outstanding: number | undefined;
  /** Their unpaid bills at this branch, for picking. */
  owedBills: OwedBill[];
  /** Their opening balance (old khata dues), paid before any bill unless bills are picked. */
  opening: { id: string; amount: number; paid: number; asOf: string } | null;
  timeZone?: string;
}) {
  const queryClient = useQueryClient();
  // On a fallback counter selling from its offline copy, receipts wait for the server.
  const onFallback = !!useFallbackStatus()?.active;
  const [mode, setMode] = useState<CustomerReceiptMode>(canTakeCash ? "CASH" : "UPI");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [pickBills, setPickBills] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [last, setLast] = useState<CustomerReceipt | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; reason: string } | null>(null);

  const receipts = useQuery({
    queryKey: ["customer-receipts", customerId, branchId],
    queryFn: async () => {
      const res = await api.customers.listReceipts({ params: { id: customerId }, query: { branchId }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "Couldn't load receipts"));
      return res.body;
    },
  });

  const refresh = () => {
    for (const key of ["customer-receipts", "customer-account", "customers-module-wallet", "customer-statement", "customers-module-sales", "customers-ageing"]) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const receive = useMutation({
    mutationFn: async () => {
      const res = await api.customers.receiveReceipt({
        params: { id: customerId },
        query: { branchId },
        body: {
          amount: Number(amount),
          mode,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
          invoiceIds: pickBills ? picked : undefined,
        },
        extraHeaders: authHeaders(),
      });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "The receipt couldn't be saved"));
      return res.body;
    },
    onSuccess: (receipt) => {
      setLast(receipt);
      setAmount("");
      setReference("");
      setNote("");
      setPicked([]);
      setPickBills(false);
      refresh();
    },
  });

  const cancel = useMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => {
      const res = await api.customers.cancelReceipt({ params: { id: customerId, receiptId: id }, query: { branchId }, body: { reason }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "The receipt couldn't be cancelled"));
      return res.body;
    },
    onSuccess: () => {
      setCancelling(null);
      refresh();
    },
  });

  const value = Number(amount);
  const validAmount = amount.trim() !== "" && Number.isFinite(value) && value > 0;
  // The opening balance is listed first, like the oldest bill.
  const openingDue = opening ? Math.max(0, Math.round((opening.amount - opening.paid) * 100) / 100) : 0;
  const pickable = [
    ...(opening && openingDue > 0 ? [{ id: opening.id, label: "Opening balance", date: `${opening.asOf}T12:00:00.000Z`, due: openingDue }] : []),
    ...owedBills.map((bill) => ({ id: bill.id, label: bill.invoiceNo, date: bill.createdAt, due: invoiceDue(bill) })),
  ];
  const pickedDue = pickable.filter((row) => picked.includes(row.id)).reduce((sum, row) => sum + row.due, 0);
  const payable = pickBills ? pickedDue : (outstanding ?? 0);
  const advance = validAmount ? Math.max(0, Math.round((value - payable) * 100) / 100) : 0;
  const cashBlocked = mode === "CASH" && !canTakeCash;
  const referenceLabel = MODES.find((m) => m.value === mode)?.referenceLabel ?? "Reference";
  const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone, day: "2-digit", month: "short", year: "numeric" }).format(new Date(iso));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!validAmount || cashBlocked || (pickBills && picked.length === 0)) return;
    receive.mutate();
  };

  return (
    <div className="card p-5 print:hidden" data-tour="customers-receive">
      <h3 className="text-sm font-semibold text-slate-900">Receive payment</h3>
      <p className="mt-0.5 text-xs text-slate-500">
        Money {customerName} pays against what they owe. It pays their oldest bills first; anything over is kept as an advance in their wallet.
      </p>
      {onFallback ? (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Receipts can't be recorded while this counter works without the server; record it once the server is back.</p>
      ) : (
        <form className="mt-3 space-y-3" onSubmit={onSubmit}>
          <div className="grid gap-2 sm:grid-cols-3">
            <div>
              <label className="field-label" htmlFor="receipt-mode">Paid by</label>
              <select id="receipt-mode" className="field" value={mode} onChange={(e) => setMode(e.target.value as CustomerReceiptMode)}>
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="receipt-amount">Amount</label>
              <input id="receipt-amount" className="field" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="receipt-reference">{referenceLabel}</label>
              <input id="receipt-reference" className="field" maxLength={100} placeholder="Optional" value={reference} onChange={(e) => setReference(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="receipt-note">Note</label>
            <input
              id="receipt-note"
              className="field"
              maxLength={300}
              placeholder="Optional: invoice numbers, who collected it…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {cashBlocked ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">Cash goes in a drawer: open a register at this branch to take it, or pick another mode.</p>
          ) : null}

          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={pickBills} onChange={(e) => setPickBills(e.target.checked)} disabled={pickable.length === 0} />
            Pay particular bills instead of the oldest first
          </label>
          {pickBills ? (
            <ul className="max-h-48 divide-y divide-slate-100 overflow-auto rounded-md border border-slate-200 text-sm">
              {pickable.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={picked.includes(row.id)}
                      onChange={(e) => setPicked((prev) => (e.target.checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)))}
                    />
                    <span className="font-mono text-xs">{row.label}</span>
                    <span className="text-xs text-slate-500">{day(row.date)}</span>
                  </label>
                  <span className="tabular-nums">{inr(row.due)}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600 tabular-nums">
              {pickBills ? `Picked bills owe ${inr(pickedDue)}` : `Owed now ${outstanding === undefined ? "…" : inr(outstanding)}`}
              {validAmount ? ` · owed after ${inr(Math.max(0, (outstanding ?? 0) - Math.min(value, payable)))}` : ""}
              {advance > 0 ? ` · ${inr(advance)} kept as advance` : ""}
            </p>
            <button
              className="btn-primary"
              type="submit"
              disabled={receive.isPending || !validAmount || cashBlocked || (pickBills && picked.length === 0)}
            >
              {receive.isPending ? "Saving..." : "Record receipt"}
            </button>
          </div>
          {receive.isError ? <p className="text-xs text-rose-700">{(receive.error as Error).message}</p> : null}
        </form>
      )}

      {last ? (
        <div className="mt-3 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-800" role="status">
          Receipt <span className="font-mono font-semibold">{last.receiptNo}</span>: {inr(last.amount)} by {modeLabel(last.mode).toLowerCase()}
          {last.allocations.length > 0 ? `, paying ${last.allocations.map((a) => a.invoiceNo).join(", ")}` : ""}
          {last.advance > 0 ? `; ${inr(last.advance)} kept as advance` : ""}. Owed now {inr(last.outstandingAfter ?? 0)}.
        </div>
      ) : null}

      {(receipts.data ?? []).length > 0 ? (
        <div className="mt-5">
          <h4 className="eyebrow">Receipts</h4>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {(receipts.data ?? []).slice(0, 20).map((receipt) => (
              <li key={receipt.id} className="py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className={receipt.cancelledAt ? "text-slate-400 line-through" : ""}>
                    <span className="font-mono text-xs">{receipt.receiptNo}</span>
                    <span className="ml-2 text-xs text-slate-500">{day(receipt.createdAt)} · {modeLabel(receipt.mode)}{receipt.reference ? ` ${receipt.reference}` : ""}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold tabular-nums">{inr(receipt.amount)}</span>
                    {isAdmin && !receipt.cancelledAt ? (
                      <button className="text-xs font-semibold text-rose-700 hover:underline" type="button" onClick={() => setCancelling({ id: receipt.id, reason: "" })}>
                        Cancel
                      </button>
                    ) : null}
                  </div>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {receipt.cancelledAt
                    ? `Cancelled by ${receipt.cancelledByName ?? "an admin"}: ${receipt.cancelReason ?? ""}`
                    : [
                        receipt.allocations.length > 0 ? `Paid ${receipt.allocations.map((a) => `${a.invoiceNo} (${inr(a.amount)})`).join(", ")}` : null,
                        receipt.advance > 0 ? `${inr(receipt.advance)} kept as advance` : null,
                        receipt.note,
                        `by ${receipt.createdByName}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                </p>
                {cancelling?.id === receipt.id ? (
                  <form
                    className="mt-2 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      cancel.mutate(cancelling);
                    }}
                  >
                    <input
                      className="field"
                      placeholder="Why is it cancelled?"
                      value={cancelling.reason}
                      onChange={(e) => setCancelling({ id: receipt.id, reason: e.target.value })}
                      autoFocus
                    />
                    <button className="btn-secondary shrink-0" type="button" onClick={() => setCancelling(null)}>Keep</button>
                    <button className="btn-primary shrink-0" type="submit" disabled={cancel.isPending || cancelling.reason.trim().length < 3}>
                      {cancel.isPending ? "Cancelling..." : "Cancel receipt"}
                    </button>
                  </form>
                ) : null}
                {cancelling?.id === receipt.id && cancel.isError ? <p className="mt-1 text-xs text-rose-700">{(cancel.error as Error).message}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
