import { bankDetailsSchema, type BankAccountType, type BankDetails } from "@pos/contracts";

/** The bank account and UPI ID fields as typed. */
export type BankDetailsForm = {
  accountName: string;
  bankName: string;
  accountNo: string;
  ifsc: string;
  branch: string;
  accountType: BankAccountType | "";
  upiId: string;
};

export const bankDetailsForm = (details: BankDetails | null | undefined): BankDetailsForm => ({
  accountName: details?.accountName ?? "",
  bankName: details?.bankName ?? "",
  accountNo: details?.accountNo ?? "",
  ifsc: details?.ifsc ?? "",
  branch: details?.branch ?? "",
  accountType: details?.accountType ?? "",
  upiId: details?.upiId ?? "",
});

/** What to save: null when every field is empty; throws the first problem otherwise. */
export function bankDetailsFromForm(form: BankDetailsForm): BankDetails | null {
  if (Object.values(form).every((value) => !value.trim())) return null;
  const parsed = bankDetailsSchema.safeParse({ ...form, accountType: form.accountType || null });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Check the bank details.");
  return parsed.data;
}

const ACCOUNT_TYPES: Array<{ value: BankAccountType; label: string }> = [
  { value: "CURRENT", label: "Current" },
  { value: "SAVINGS", label: "Savings" },
  { value: "OVERDRAFT", label: "Overdraft (OD)" },
  { value: "CASH_CREDIT", label: "Cash credit (CC)" },
];

/** The account holder, bank, number, IFSC, branch, type and UPI ID. */
export function BankDetailsFields({ value, onChange }: { value: BankDetailsForm; onChange: (value: BankDetailsForm) => void }) {
  const field = (key: keyof BankDetailsForm, label: string, placeholder = "", transform = (text: string) => text) => (
    <label className="block text-sm text-slate-600">
      {label}
      <input
        className="field mt-1"
        value={value[key]}
        placeholder={placeholder}
        onChange={(e) => onChange({ ...value, [key]: transform(e.target.value) })}
      />
    </label>
  );
  const ifscProblem = value.ifsc.trim() && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value.ifsc.trim()) ? "4 letters, a 0, then 6 letters or digits" : "";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {field("accountName", "Account holder")}
      {field("bankName", "Bank", "e.g. HDFC Bank")}
      {field("accountNo", "Account number", "", (text) => text.replace(/\s+/g, ""))}
      <div>
        {field("ifsc", "IFSC", "e.g. HDFC0001234", (text) => text.toUpperCase().replace(/\s+/g, ""))}
        {ifscProblem ? <p className="mt-1 text-xs text-rose-700">{ifscProblem}</p> : null}
      </div>
      {field("branch", "Bank branch (optional)")}
      <label className="block text-sm text-slate-600">
        Account type (optional)
        <select
          className="field mt-1"
          value={value.accountType}
          onChange={(e) => onChange({ ...value, accountType: e.target.value as BankAccountType | "" })}
        >
          <option value="">Not shown</option>
          {ACCOUNT_TYPES.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </label>
      {field("upiId", "UPI ID (for the payment QR)", "e.g. shopname@okhdfc", (text) => text.trim())}
    </div>
  );
}
