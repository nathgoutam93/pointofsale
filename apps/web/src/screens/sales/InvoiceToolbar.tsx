import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { IconPrinter } from "../../components/icons";
import { StatusBadge } from "../../components/StatusBadge";
import { CancelInvoiceModal } from "./CancelInvoiceModal";
import type { Cancellation, CancelInvoicePayload } from "./cancellation";
import type { CurrentInvoice } from "./types";

/** The bill on show's number and status, with Cancel Invoice, Print and Settle. */
export function InvoiceToolbar({
  title,
  currentInvoice,
  cancellation,
  cancelInvoice,
  printing,
  onPrint,
  asA4,
  onToggleA4,
  onSettle,
  canTakePayment,
  pendingAmount,
  settlePending,
}: {
  title: string;
  currentInvoice: CurrentInvoice | null;
  /** Whether this user may cancel the bill now (null: they may not cancel bills, or it is loading). */
  cancellation: Cancellation | null | undefined;
  cancelInvoice: {
    isPending: boolean;
    mutate: (payload: CancelInvoicePayload, options?: { onSuccess?: () => void }) => void;
  };
  printing: boolean;
  onPrint: () => void;
  /** The bill is shown (and printed) as an A4 invoice instead of on the branch's paper. */
  asA4: boolean;
  onToggleA4: () => void;
  onSettle: () => void;
  /** Payments are taken only at the branch where this user's register is open. */
  canTakePayment: boolean;
  /** What is still owed on the bill. */
  pendingAmount: number;
  settlePending: boolean;
}) {
  const [cancelling, setCancelling] = useState(false);
  const live = currentInvoice && currentInvoice.status !== "CANCELLED" ? cancellation : null;
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3 print:hidden">
      <div className="flex min-w-0 items-center gap-3">
        <h2 className="page-title truncate">
          {title}
        </h2>
        {currentInvoice ? <StatusBadge status={currentInvoice.status} /> : null}
      </div>
      <div className="flex items-center gap-2" data-tour="sales-actions">
        {live?.allowed ? (
          <button className="btn-danger" disabled={cancelInvoice.isPending} onClick={() => setCancelling(true)}>
            Cancel Invoice
          </button>
        ) : null}
        {live && !live.allowed && live.creditNoteInstead && currentInvoice ? (
          // Why it can't be cancelled, and the way out: a credit note on it.
          <Link to="/returns" search={{ invoice: currentInvoice.invoiceNo }} className="btn-secondary" title={live.reason ?? undefined}>
            Make Credit Note
          </Link>
        ) : null}
        {cancelling && live?.allowed && currentInvoice ? (
          <CancelInvoiceModal
            invoiceNo={currentInvoice.invoiceNo}
            invoiceId={currentInvoice.id}
            check={live}
            pending={cancelInvoice.isPending}
            onCancel={(payload) => cancelInvoice.mutate(payload, { onSuccess: () => setCancelling(false) })}
            onClose={() => setCancelling(false)}
          />
        ) : null}
        <button
          className={asA4 ? "btn-primary" : "btn-secondary"}
          aria-pressed={asA4}
          title="Show and print this bill as a full-page A4 invoice"
          onClick={onToggleA4}
        >
          A4
        </button>
        <button
          className="btn-secondary"
          disabled={printing}
          onClick={onPrint}
        >
          <IconPrinter width={16} height={16} />
          {printing ? "Printing…" : "Print"}
        </button>
        <button
          className="btn-primary"
          onClick={onSettle}
          title={canTakePayment ? undefined : "Open a register at this branch to take payments"}
          disabled={
            !canTakePayment ||
            !currentInvoice ||
            pendingAmount <= 0 ||
            currentInvoice.status === "CANCELLED" ||
            settlePending
          }
        >
          Settle
        </button>
      </div>
    </div>
  );
}
