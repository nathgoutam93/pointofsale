import { useQuery } from "@tanstack/react-query";
import { api, authHeaders } from "../../lib/api";

/** Whether this user may cancel the bill now, and the money on it (GET /sales/:id/cancellation). */
export type Cancellation = {
  allowed: boolean;
  reason: string | null;
  creditNoteInstead: boolean;
  confirmNotFiled: boolean;
  period: string;
  /** The return the bill is reported in, and its due date (YYYY-MM-DD). */
  returnName: "GSTR-1" | "IFF";
  dueDate: string;
  walletPaid: number | string;
  refundable: number | string;
  advanceAllowed: boolean;
};

export type CancelRefundMode = "CASH" | "UPI" | "BANK_TRANSFER" | "WALLET";

export type CancelInvoicePayload = {
  invoiceId: string;
  reason: string;
  refundMode?: CancelRefundMode;
  refundReference?: string;
  gstr1NotFiled?: boolean;
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "October 2026" for 2026-10. */
export function periodLabel(period: string) {
  const [year, month] = period.split("-").map(Number);
  return `${MONTHS[month - 1]} ${year}`;
}

/** The server's answer for the bill on show, for users who may cancel bills; null otherwise. */
export function useCancellation(invoiceId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["sales-cancellation", invoiceId],
    enabled: enabled && !!invoiceId,
    queryFn: async () => {
      const res = await api.sales.cancellation({ params: { id: invoiceId! }, extraHeaders: authHeaders() });
      if (res.status !== 200) throw new Error("Failed to check whether the bill can be cancelled");
      return res.body as Cancellation;
    },
  });
}
