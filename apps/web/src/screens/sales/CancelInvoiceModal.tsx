import { useState } from "react";
import { inr } from "../route-helpers";
import { periodLabel, type Cancellation, type CancelInvoicePayload, type CancelRefundMode } from "./cancellation";

/** "11 Nov 2026" for 2026-11-11. */
const dueDay = (date: string) => (date ? new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "its due date");

const REFUND_CHOICES: Array<{ value: CancelRefundMode; label: string }> = [
  { value: "CASH", label: "Cash from this register" },
  { value: "UPI", label: "UPI" },
  { value: "BANK_TRANSFER", label: "Bank transfer" },
  { value: "WALLET", label: "Keep as advance (wallet)" },
];

/**
 * Cancelling a bill: why, where what was paid goes (what came from the wallet always goes back
 * there), and, once the month's GSTR-1 is due, a tick that it isn't filed yet.
 */
export function CancelInvoiceModal({
  invoiceNo,
  invoiceId,
  check,
  pending,
  onCancel,
  onClose,
}: {
  invoiceNo: string;
  invoiceId: string;
  check: Cancellation;
  pending: boolean;
  onCancel: (payload: CancelInvoicePayload) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [refundMode, setRefundMode] = useState<CancelRefundMode>(check.advanceAllowed ? "WALLET" : "CASH");
  const [refundReference, setRefundReference] = useState("");
  const [notFiled, setNotFiled] = useState(false);
  const [error, setError] = useState("");
  const refundable = Number(check.refundable);
  const walletPaid = Number(check.walletPaid);
  const needsReference = refundMode === "UPI" || refundMode === "BANK_TRANSFER";

  const submit = () => {
    if (reason.trim().length < 3) return setError("Say why the bill is cancelled.");
    if (check.confirmNotFiled && !notFiled) return setError(`Tick that ${periodLabel(check.period)}'s ${check.returnName} is not filed yet, or make a credit note instead.`);
    setError("");
    onCancel({
      invoiceId,
      reason: reason.trim(),
      ...(refundable > 0 ? { refundMode, ...(needsReference && refundReference.trim() ? { refundReference: refundReference.trim() } : {}) } : {}),
      ...(check.confirmNotFiled ? { gstr1NotFiled: true } : {}),
    });
  };

  return (
    <div className="modal-backdrop">
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="cancel-invoice-title">
        <h3 id="cancel-invoice-title" className="text-lg font-semibold text-slate-900">
          Cancel {invoiceNo}
        </h3>
        <p className="mt-1 text-sm text-slate-600">
          It keeps its number and shows as cancelled (GSTR-1 lists it so). Its stock goes back on hand.
        </p>

        <label className="mt-4 block text-sm text-slate-600">
          Why is it cancelled?
          <input className="field mt-1" maxLength={200} value={reason} autoFocus onChange={(e) => setReason(e.target.value)} />
        </label>

        {walletPaid > 0 || refundable > 0 ? (
          <div className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
            <p className="font-semibold text-slate-700">What was paid</p>
            {walletPaid > 0 ? <p className="mt-1 text-slate-600">{inr(walletPaid)} paid from the wallet goes back to the wallet.</p> : null}
            {refundable > 0 ? (
              <>
                <label className="mt-2 block text-slate-600">
                  {inr(refundable)} paid in cash, card or UPI goes back by
                  <select className="field mt-1" value={refundMode} onChange={(e) => setRefundMode(e.target.value as CancelRefundMode)}>
                    {REFUND_CHOICES.filter((choice) => choice.value !== "WALLET" || check.advanceAllowed).map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                </label>
                {needsReference ? (
                  <label className="mt-2 block text-slate-600">
                    Reference (UTR, optional)
                    <input className="field mt-1" maxLength={64} value={refundReference} onChange={(e) => setRefundReference(e.target.value)} />
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {check.confirmNotFiled ? (
          <label className="mt-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <input type="checkbox" className="mt-0.5" checked={notFiled} onChange={(e) => setNotFiled(e.target.checked)} />
            <span>
              {periodLabel(check.period)}'s {check.returnName} is not filed yet. (It was due on {dueDay(check.dueDate)}; once filed, a bill can't be
              cancelled, only credited. This is recorded in the activity log.)
            </span>
          </label>
        ) : null}

        {error ? (
          <p className="mt-3 text-sm text-rose-700" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={pending}>
            Keep It
          </button>
          <button type="button" className="btn-danger" onClick={submit} disabled={pending}>
            {pending ? "Cancelling..." : "Cancel Invoice"}
          </button>
        </div>
      </div>
    </div>
  );
}
