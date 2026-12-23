import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, apiErrorMessage, authHeaders } from "../../lib/api";
import { inr } from "../route-helpers";
import type { AccountSummary } from "./types";

/**
 * Admins: what the customer owed before the business used this software (their paper khata's
 * balance), as of a date. It counts as their oldest bill and receipts pay it first.
 */
export function OpeningBalanceForm({
  customerId,
  branchId,
  opening,
  today,
}: {
  customerId: string;
  branchId: string;
  opening: AccountSummary["openingBalance"] | undefined;
  /** YYYY-MM-DD in the business's time zone. */
  today: string;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState("");
  const [asOf, setAsOf] = useState(today);
  const [note, setNote] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.customers.setOpeningBalance({
        params: { id: customerId },
        query: { branchId },
        body: { amount: Number(amount), asOf, note: note.trim() || undefined },
        extraHeaders: authHeaders(),
      });
      if (res.status !== 200) throw new Error(apiErrorMessage(res.body, "The opening balance couldn't be saved"));
      return res.body;
    },
    onSuccess: () => {
      setEditing(false);
      for (const key of ["customer-account", "customer-statement", "customers-ageing"]) queryClient.invalidateQueries({ queryKey: [key] });
    },
  });

  const startEditing = () => {
    setAmount(opening ? String(opening.amount) : "");
    setAsOf(opening?.asOf ?? today);
    setNote(opening?.note ?? "");
    save.reset();
    setEditing(true);
  };
  const value = Number(amount);
  const valid = amount.trim() !== "" && Number.isFinite(value) && value >= 0 && !!asOf && asOf <= today;

  return (
    <div className="card max-w-md p-5 print:hidden">
      <h3 className="text-sm font-semibold text-slate-900">Opening balance</h3>
      <p className="mt-0.5 text-xs text-slate-500">
        What they owed before you started billing here, such as their old khata balance. It is their oldest dues; payments received clear it first.
      </p>
      {!editing ? (
        <div className="mt-3 flex items-center justify-between gap-3 text-sm">
          <p className="text-slate-700">
            {opening && opening.amount > 0 ? (
              <>
                <span className="font-semibold tabular-nums">{inr(opening.amount)}</span> as of {opening.asOf}
                {opening.paid > 0 ? <span className="text-slate-500"> · {inr(opening.paid)} paid</span> : null}
                {opening.note ? <span className="block text-xs text-slate-500">{opening.note}</span> : null}
              </>
            ) : (
              <span className="text-slate-500">None</span>
            )}
          </p>
          <button className="btn-secondary shrink-0" type="button" onClick={startEditing}>
            {opening ? "Change" : "Set"}
          </button>
        </div>
      ) : (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="field-label" htmlFor="opening-amount">Amount owed</label>
              <input id="opening-amount" className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div>
              <label className="field-label" htmlFor="opening-as-of">As of</label>
              <input id="opening-as-of" className="field" type="date" max={today} value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="opening-note">Note</label>
            <input id="opening-note" className="field" maxLength={200} placeholder="Optional" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {opening && opening.paid > 0 ? (
            <p className="text-xs text-slate-500">{inr(opening.paid)} has been paid off it, so it can't be less than that.</p>
          ) : null}
          {save.isError ? <p className="text-xs text-rose-700">{(save.error as Error).message}</p> : null}
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" type="button" onClick={() => setEditing(false)}>Cancel</button>
            <button className="btn-primary" type="submit" disabled={!valid || save.isPending}>
              {save.isPending ? "Saving..." : "Save opening balance"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
