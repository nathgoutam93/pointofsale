// Shapes used by the Returns screen and its parts.

/** How what is left of a credit note is settled, once the customer's dues are taken off. */
export type ReturnRefundMode = "CASH" | "UPI" | "BANK_TRANSFER" | "WALLET" | "REPLACEMENT";

/** How what was left of a credit note went, in words. */
export const REFUND_MODE_LABEL: Record<ReturnRefundMode, string> = {
  CASH: "Refunded in cash",
  UPI: "Refunded by UPI",
  BANK_TRANSFER: "Refunded by bank transfer",
  WALLET: "Kept as advance",
  REPLACEMENT: "For replacement goods",
};

/** Short, for the list. */
export const REFUND_MODE_BADGE: Record<ReturnRefundMode, string> = {
  CASH: "CASH",
  UPI: "UPI",
  BANK_TRANSFER: "BANK",
  WALLET: "ADVANCE",
  REPLACEMENT: "REPLACEMENT",
};

/** A line of the bill being returned against: what can still come back, and what is coming back. */
export type ReturnLine = {
  lineId: string;
  itemId: string;
  itemName: string;
  soldQty: number;
  alreadyReturned: number;
  availableQty: number;
  leastCount: number;
  leastCountStep: string;
  rate: number;
  returnQty: number;
  amount: number;
};
