# Accountant review: plan

Written 2026-12-21 from the accountant's review ("Billing software – changes required", 18
points). Each item gives the points it covers, why it matters, what exists today, what to do and
when it is done. Items are in the order to build them. Points this plan rejects or changes are
marked **Changed from the request**, with the reason; tell the accountant before building them.

How to pick one up:
1. Read the item and the files it names; check them first, as paths may have moved.
2. Keep the suites green: `pnpm --filter @pos/api test`, `pnpm --filter @pos/contracts test`,
   `pnpm -r typecheck`.
3. Any new document or money movement must also work on the fallback counter, or the fallback
   counter must refuse it clearly (see "Fallback counter" in the README and `apps/api/src/fallback`).
4. Tick items off here and add a line to the progress log at the end.

---

## Decisions (settled 2026-12-21)

- **Unregistered buyer label (point 4):** print the name if one was typed. Otherwise the A4 tax
  invoice says "Buyer: Unregistered (B2C)" and the thermal receipt has no customer line. Never
  "Walk-in" or "Cash Sale". Item 3.
- **Where a credit note's value goes (point 3):** (1) off what is owed on the original bill,
  automatically (as today); (2) for a named customer, off their other unpaid bills, oldest first,
  automatically; (3) the rest: the user picks advance (default for named customers), refund
  (cash/UPI/bank) or replacement. Unregistered buyers: refund or replacement only. Item 3.
- **When an invoice stops being cancellable (point 1):** admins may cancel until the invoice's
  month's GSTR-1 is marked filed. No automatic lock on the due date. After the 11th of the next
  month, the admin must tick "This month's GSTR-1 is not filed yet", which is recorded in the
  activity log. Cashiers keep today's rule (same day, unpaid). A business may set a stricter
  limit in days. Item 6.
- **Receipt allocation (point 10):** oldest bill first, automatically, with an optional "pick
  bills" mode. The opening balance counts as the oldest bill. Any excess is an advance, used
  automatically on the customer's next credit bill and shown there as "Advance adjusted".
  Item 2.
- **Activity history (point 17):** show the last 90 days by default, with a date filter for
  older entries. Never delete. Item 9.
- **Bank details:** set once per business, with an optional per-branch override. Item 4.
- **Fallback counter:** refuses party receipts at first (it can still sell). Item 2.
- Points 1 and 17 differ from what the accountant asked for. Tell them before building
  items 6 and 9.

---

## 1. GSTR-1 JSON: prove it uploads (point 12)

**Why:** if the JSON fails on the portal, GST users can't use the software; nothing else in this
plan matters to them until it works.

**Today:** `apps/api/src/gst/gstr1.ts` builds B2B, B2CS, B2CL (₹1 lakh threshold), CDNR, CDNUR,
nil, HSN (B2B/B2C tables) and the document summary. Nothing stops a buyer GSTIN that equals the
seller's own, which the portal rejects and is the likely cause of the failed upload.

**Do:**
- Refuse a customer GSTIN equal to any of the business's own GSTINs (customers service and
  `BuyerFields.tsx` at checkout). Validate the GSTIN checksum there too, if not done already.
- In `gstr1.ts`, report an error problem for any B2B invoice or CDNR note whose buyer GSTIN is
  the seller's GSTIN (for invoices made before the check).
- Test on a separate test business, not a live GSTIN. Uploading to a live GSTIN saves the test
  data in that business's real GSTR-1 draft; if that happens, reset or delete it on the portal
  before filing.
- Test set: 2–3 B2B invoices to a different valid GSTIN (one inter-state), B2CS bills, one B2CL
  bill over ₹1 lakh inter-state, one credit note against a B2B invoice, one cancelled invoice.
  Upload; if it fails, download the error file and open it in the GST Offline Utility.
- Fix what the error file shows; add each case as a test in `apps/api/test`.

**Done when:** a JSON from the test business uploads without errors, the own-GSTIN check is in,
and the accountant has seen the result.

---

## 2. Party receipts and ledger (point 10)

**Why:** the accountant's main requirement. Wholesale and grocery customers buy on credit across
many bills and pay in lumps.

**Today:**
- `receivables.service.ts` has the customer account, ageing, statement by period and statement
  by email. There are credit limits and payment terms.
- Money comes in only against one bill: `POST /sales/:id/settle`. There is no receipt from a
  party.
- The wallet (`WalletAccount`, `/customers/:id/wallet/topup`) is prepaid credit. Don't use it
  for this (the accountant was explicit, and mixing them double-counts).

**Do:**
- New model `CustomerReceipt`:
  - **Fields:** receiptNo (new `DocumentKind` RECEIPT, per financial year), branch, customer,
    amount, mode (cash/UPI/card/bank/cheque), reference, note (free text: invoice refs, cheque
    no., who collected), createdBy, registerSessionId for cash, and unallocated amount.
  - **Allocation:** writes ordinary `Payment` rows on each bill it pays, with a `receiptId` link.
    `paidTotal`, status, due and ageing then keep working unchanged.
  - **Default:** oldest bill first. Optional "pick bills" mode. Any excess stays unallocated as
    the customer's advance and is used first on their next credit bill.
- **Opening balance:** a dated amount per customer for khata moving off paper. It is shown on the
  statement and paid first by receipts.
- **API:** `POST /customers/:id/receipts`, `GET /customers/:id/receipts`, and cancelling a
  receipt (admin, with reason; reverses its payments; audited).
- **Statement:** lists bills, credit notes, receipts and the opening balance with a running
  balance. Add a printable A4 layout next to the existing email.
- **UI:** "Receive payment" on the customer card and the customer list. Show outstanding after
  the receipt before saving. Print or share the receipt.
- **Cash:** cash receipts count in the register session and in closing the register.
- **Fallback counter:** refuse receipts there at first, with a clear message. Revisit later.

**Done when:** the accountant's example works end to end: five ₹20,000 bills, a ₹20,000 receipt,
statement showing ₹80,000. Partial and excess receipts work, cancelling a receipt restores the
bills, and the register totals include cash receipts.

---

## 3. Credit notes replace "returns" (points 2, 3, 4)

**Why:** "Return" is confused with GST returns. A credit note need not mean money went back, and
the printed one lacks fields GST requires.

**Today:**
- `ReturnInvoice` already numbers credit notes per series and year, and splits the value into
  `dueAdjusted` and `refundAmount`.
- Refund mode is CASH or WALLET only (`returns.service.ts:78`).
- The printout (`returnReceiptDocument` in `packages/contracts/src/receiptDocuments.ts`) is
  titled REFUND/RETURN and shows refund mode and total refund.
- Unregistered bills print the customer named "Walk In Customer"
  (`customers.service.ts:49`).

**Do:**
- **Rename everywhere a user sees it:** Returns → Credit Notes, "New Return" → "New Credit Note",
  reports, tour (`apps/web/src/tour/tours.ts`), exports column names. Keep "Goods returned" as one
  of the reasons, alongside price correction and damaged.
- **Settling the value:** first off what is owed (as now). For the rest, the user picks:
  refund (cash/UPI/bank), keep as the customer's advance (item 2's unallocated balance, not the
  wallet), or replacement. Replacement saves the credit note and opens a new sale prefilled with
  the returned lines, settled from the credit.
- **Printed credit note** (Rule 53(1A)):
  - Title "CREDIT NOTE", note no. and date, original invoice no. and date.
  - Supplier name, address and GSTIN. Buyer name, address and GSTIN when registered.
  - Lines with taxable value, rate and tax, then "Total".
  - No refund mode or refund lines on the document. Those stay on screen and in the register.
- **Time limit** (Section 34(2)): refuse, or warn admins, when a credit note against a registered
  buyer's invoice is made after 30 November following the invoice's financial year.
- **Unregistered buyer label** (per the decision above): print no name unless typed; no
  "Walk-in", no "Cash Sale". Apply to invoices too, not just credit notes. Rename the stored
  record to "Unregistered buyer" in a migration.
- **Unregistered buyer details:** for a sale of ₹50,000 or more to an unregistered buyer, require
  name, address and state at checkout (Rule 46).

**Done when:** no screen or print says "Return/Refund" for this flow. A credit note against a
fully paid bill can be saved as advance or replacement with no money moving. The printed note has
all the fields above. GSTR-1 output is unchanged (tests).

---

## 4. Tax invoice print: terms, bank details, payment QR (points 7, 8, 9)

**Why:** credit customers need to know when to pay and how.

**Today:** `SaleInvoice.dueDate` is set from `Customer.paymentTermsDays` and shown on screen
(`InvoiceDetailsCard.tsx:78`), but `saleReceiptDocument` doesn't print it. There are no bank
fields. The barcode is the invoice number, used for returns.

**Do:**
- **Print terms:** "Credit terms: 30 days · Due: 20/01/2027" when the bill has a due date. Allow
  changing a customer's terms at any time (already admin-only; keep that). Optionally override
  the terms on one bill at checkout.
- **Bank details:** BusinessSettings gets account holder name, bank, account no., IFSC, branch,
  account type and UPI ID, with an optional per-branch override. Validate the IFSC format. Print
  them near the bottom, above the barcode, on every tax invoice (A4 and thermal).
- **Payment QR:** a UPI QR `upi://pay?pa=<UPI ID>&pn=<name>&am=<amount due>&tn=<invoice no>`, made
  per bill with the amount still owed. Leave it off a bill already paid. Label it "Scan to pay"
  and the barcode "Invoice no. (for returns)" so they aren't confused. Check whether a QR encoder
  is already a dependency before adding one; it must render offline in the desktop app.
- Settings: a "Print bank details" and "Print payment QR" switch each.

**Done when:** a credit bill prints terms, due date, bank details and a QR that a UPI app opens
with the right amount and note, on both A4 and 80 mm thermal.

---

## 5. Purchase returns and debit notes (points 5, 6)

**Why:** suppliers ask for a debit note before they issue their credit note.

**Today:** `PurchaseReturn` exists (`POST /purchases/:id/returns`). It moves stock back, reverses
ITC in GSTR-3B (`gstr3b.ts`) and stays out of GSTR-1 (correct; keep it so). The UI says "Send
back" (`PurchaseDetail.tsx`). `Purchase` already stores `supplierInvoiceNo` and
`supplierInvoiceDate`. There is no printable document and no own numbering series.

**Do:**
- Rename "Send back" → "Purchase Return" everywhere (UI, e2e `suppliers.spec.ts`, tour).
- Number debit notes in a series per financial year (new `DocumentKind` DEBIT_NOTE). Keep old
  `returnNo` values as they are.
- Printable and downloadable debit note (A4): our name, address and GSTIN; supplier name and
  GSTIN; debit note no. and date; supplier invoice no. and date; lines with qty, taxable value,
  rate and tax; total; reason.
- Lower what we owe the supplier by the debit note (check `SupplierPayment` and supplier balance
  handling) and show it in the supplier's statement.
- Add a test that a purchase return never appears in GSTR-1.

**Done when:** a purchase return prints as a debit note with the supplier's invoice reference,
lowers stock and the supplier's balance, and GSTR-1 is unchanged.

---

## 6. Invoice cancellation (point 1). Changed from the request

**Why:** the accountant can't cancel a 40-day-old invoice.

**Today:** only unpaid drafts, only on the day they were made
(`sales.service.ts:311-331`, `SalesPage.tsx:197-207`). This is a rule, not a bug. Separately,
`BusinessSettings.returnWindowDays` limits cashiers (not admins) making returns; the option the
accountant saw disappear may be either one.

**Changed from the request:** "cancel at any time by default" would let users cancel invoices
already reported in a filed GSTR-1, which GST does not allow; the fix after filing is a credit
note. So:
- New `GstFiling` record (GSTIN, return, period, filed at, by), set by "Mark as filed" on the
  GSTR-1 screen and undone by an admin. It also helps items 7–8.
- **Admins** may cancel any invoice whose month's GSTR-1 isn't marked filed. After that, the
  screen offers "Make credit note" instead and says why.
- **Optional setting** "Cancel invoices within N days" for businesses that want it stricter.
- **Cashiers** keep today's rule (same day, unpaid).
- **Cancelling a paid invoice** first asks where the money goes: refund or the customer's
  advance (item 2). Stock goes back, the invoice keeps its number with status CANCELLED, and the
  cancellation is audited with a reason. It already goes in GSTR-1's document summary as
  cancelled; keep that.
- Rename the return-window setting in the UI so it can't be mistaken for this.
- If e-invoicing is ever added: the IRN can be cancelled only within 24 hours.

**Done when:** the 1 Oct / 11 Nov example cancels while October is unfiled, is refused with a
credit-note offer once October is marked filed, and paid-invoice cancellation records its money.

---

## 7. Registers and financial-year filtering (points 11, 16)

**Do:**
- Reports gets Sales Register, Purchase Register, Credit Note Register and Debit Note Register.
  Each has one row per document, with tax split, buyer or supplier GSTIN, and status, plus CSV
  and print. Reuse `exports.service.ts` and `reports` where they already do this.
- A financial-year picker (Apr–Mar, from `fiscalYear` already on documents) plus a custom range
  on Sales, Purchases, Credit Notes and the customer page. Search by invoice no. across all years.
- Check that the indexes on `createdAt` / `customerId` keep a three-year list fast.

**Done when:** a two-year-old invoice and its lines can be found in two clicks, and the four
registers export.

---

## 8. IFF export for quarterly filers (point 13)

**Do:**
- Business setting: GST filing frequency (monthly / quarterly, QRMP).
- For quarterly filers, the GSTR-1 screen offers "IFF" for the quarter's first two months: B2B
  and CDNR only, from the same code as GSTR-1. Warn past the ₹50 lakh per month IFF limit.
- The quarter's GSTR-1 then leaves out what went in IFF.

**Done when:** an IFF JSON for M1 uploads on the test business (item 1's method).

---

## 9. Activity history (point 17). Changed from the request

**Changed from the request:** deleting entries after 90 days breaks GST Rule 56(8), which needs a
log of every edited or deleted entry. Records are kept about 6 years (Section 36), and companies
have an 8-year audit-trail rule. It would also erase the only record of item 6's cancellations.

**Do:** `ActivityPage.tsx` shows the last 90 days by default, with a date filter for older
entries. No deletion job. No manual clearing.

**Done when:** day-91 entries are hidden by default and still findable.

---

## 10. Later

- **GSTR-9 working report (point 14):** annual totals of outward supplies, credit notes, ITC from
  purchases less purchase returns, and HSN summary, per GSTIN, as CSV and print. Tax-paid tables
  come from filed GSTR-3Bs, so label it a working report. It's optional below ₹2 crore turnover,
  which is most users.
- **Separate Offline Utility CSVs (point 15):** b2b, b2cs, b2cl, cdnr, cdnur, hsn (B2B and B2C),
  docs, exemp, in the Offline Utility's formats, from the same data as the JSON. The accountant
  agreed this can follow launch.
- **Tutorials (point 18):** videos and PDFs for registration, first setup, sales, purchases,
  credit notes, bank details and customer credit. Record them after items 2–4 land, so they show
  the new screens. Not code work; the in-app tour GIFs (`apps/web/src/tour`) can be reused.

---

## Progress log

- 2026-12-21: plan written; decisions settled.
- 2026-12-21: item 1, code part: a customer's GSTIN may not be the business's or a branch's own
  (create and update), checkout refuses a customer saved with it earlier, and GSTR-1 reports an
  error for any B2B invoice or credit note to the seller's own GSTIN. Tests in
  `b2b-customers.test.ts` and `gstr1-builder.test.ts`. Still to do: the portal upload test.
- 2026-12-21: item 2, receipts part: `CustomerReceipt` with allocations
  (`customer-receipts.service.ts`), `POST/GET /customers/:id/receipts` and admin cancel, on the
  statement and in register totals (and the fallback copy's register baseline), "Receive
  payment" panel on Customers. Tests: `customer-receipts.test.ts`, e2e `receipts.spec.ts`.
  Still to do in item 2: ~~opening balances~~ (done, next entry); using an advance automatically on the next credit bill
  (an advance sits in the wallet for now and can pay a bill at checkout as wallet); a printable
  receipt for the customer.
- 2026-12-21: item 2, opening balances: `CustomerOpeningBalance` (one per customer, as of a date),
  `PUT /customers/:id/opening-balance` (admins), counted in outstanding, credit limit, ageing,
  statement ("Dues before billing here") and the fallback copy's balances; receipts pay it first
  or when picked, and cancelling reverses it. Opening balance card on Customers for admins.
  Item 2 is left with: using an advance automatically on the next credit bill; a printable receipt.
- 2026-12-21: item 3, credit notes:
  - Settlement: after the bill's own dues, a credit note pays the customer's opening balance and
    other unpaid bills oldest first (`CreditNoteAllocation`, `otherBillsAdjusted`). The rest is
    refunded by cash, UPI or bank transfer (with a reference), kept as an advance, or kept for
    replacement. `RefundMode` enum; the old column was converted in place.
  - Replacement: the new bill is paid with the payment mode `CREDIT_NOTE` and the note's number
    (same branch, same customer, never more than is left). Offered at the POS and when settling a
    bill; not on a fallback counter.
  - Printed credit note per Rule 53(1A), with no refund lines; the sales register CSV says how each
    note was settled.
  - Renamed to Credit Notes on screen, in the tour, reports, activity, statement and permissions.
  - Section 34(2): refused (for everyone) on a registered buyer's tax invoice after 30 November
    following its financial year. Decided: refuse rather than warn, since the tax can't be cut then.
  - Unregistered buyer: stand-in customer renamed "Unregistered buyer" (migration); prints a typed
    name only, "Buyer: Unregistered (B2C)" on A4 tax invoices, nothing on slips. Rule 46: a tax
    invoice of ₹50,000 or more to a buyer without a GSTIN needs a name and address (walk-in
    address field at the POS), stored on the bill and printed with the state.
  - Tests: `credit-notes.test.ts`, additions to `b2b-customers.test.ts`, receipt builder tests,
    e2e `credit-notes.spec.ts`.
- 2026-12-21: item 4, tax invoice print:
  - Bank details (`bankDetailsSchema` in `paymentDetails.ts`, IFSC and UPI ID checked) on
    BusinessSettings with "Print bank details" and "Print payment QR" switches, and a per-branch
    override that replaces the business's account whole. Migration `20261221160000_bank_details`.
  - Printed above the barcode on A4 and receipt: "Pay to" lines, then a UPI QR
    (`upi://pay?pa=&pn=&am=<due>&cu=INR&tn=<invoice no>`) labelled "Scan to pay" while something is
    owed; the barcode is then labelled "Invoice no. (for returns)". The QR is SVG from
    `qrcode-generator`, so it renders offline; a test decodes it back with jsQR.
  - "Credit terms: N days · Due: dd-mm-yyyy" on a bill with a due date and a balance.
  - Emailed bills: bank details and terms, no QR.
  - Not done: overriding the terms on one bill at checkout (the customer's terms apply).
  - Tests: `paymentDetails.test.ts`, `bank-details.test.ts`, e2e `bank-details.spec.ts`.
- 2026-12-21: item 5, purchase returns and debit notes:
  - "Send back" is "Purchase Return" on Purchases, the supplier statement ("Debit note"), stock
    ledger, activity and tour.
  - Numbered `{branch}D/{YY}/{count}` (`MAID/26/00001`) per branch and financial year
    (`DocumentKind.DEBIT_NOTE`, migration `20261221170000_debit_note_series`); purchases have no
    counter, so the series is per branch. Old `PRT-` numbers kept.
  - A4 debit note (`debitNoteDocument`), opened from the purchase ("View debit note") and right
    after saving; printed or saved as PDF from the print dialog. No PDF generator in the app, so
    "downloadable" means Save as PDF.
  - Supplier balance: already came down by returns; unchanged.
  - Tests: GSTR-1 identical before and after two returns, numbering and fields in
    `suppliers.test.ts`; `debitNote.test.ts`; e2e `suppliers.spec.ts` shows the printed note.
- 2026-12-21: item 6, invoice cancellation:
  - Rule in `apps/api/src/sales/cancellation.ts` (`cancellationRule`), served by
    `GET /sales/:id/cancellation` so the Sales screen shows Cancel Invoice or Make Credit Note
    (which opens Credit Notes on that bill, `/returns?invoice=`).
  - `GstFiling` (GSTIN, GSTR1, month, who), marked and undone on the GSTR-1 screen
    (`/gst/filings`), audited. A month can't be marked before it ends.
  - Admins: until the month is marked filed; after the 11th of the next month they tick "not filed
    yet" (in the activity log). `BusinessSettings.cancelWithinDays` for a stricter limit.
    Cashiers: unchanged (unpaid, same day).
  - Paid bills: wallet part back to the wallet (`WalletTxnType.REFUND_CANCEL`); cash/card/UPI part
    refunded (cash from the canceller's open register, counted in its expected cash and in a
    fallback copy's baseline; UPI or bank with a reference) or kept as an advance. Stored on the
    invoice (`cancelRefundAmount`, `cancelRefundMode`, …). Migration
    `20261221180000_invoice_cancellation`.
  - Refused, with the way out: bills with credit notes, paid by a credit note or taken off by
    one (credit note); paid by a customer receipt (cancel the receipt first). Not offline.
  - Decided while building: a card payment is refunded as UPI or bank transfer (or cash); there
    is no card reversal in the app. Reports' "collected by mode" still counts payments on bills
    later cancelled (it is money taken); the refund shows in the register.
  - Tests: `cancellation.test.ts` (rule incl. the 1 Oct / 11 Nov example, API), reworked cashier
    test in `checkout.test.ts`, e2e `cancel.spec.ts`.
- 2026-12-21: item 7, registers and financial-year filtering:
  - `apps/api/src/exports/registers.ts` (`DocumentRegistersService`): the four registers as
    columns, rows and totals, served by `GET /reports/registers/:kind` (table) and
    `GET /exports/registers/:kind.csv` (same rows, totals last). Admins; one branch or all they
    manage; at most three years. Cancelled invoices listed, not totalled. Credit notes show how
    they were settled; purchases ITC and what went back; debit notes ITC reversed and reason.
    The old `/exports/sales.csv` (Settings → Data) stays.
  - `from`/`to` (calendar days in the business time zone, `SettingsService.dayRange`) on
    `/sales`, `/returns` and `/purchases`. Purchases now come a page at a time with a search
    (was the newest 200, no search).
  - Web: `PeriodPicker` (All dates, the last six financial years, custom) on Sales, Credit Notes
    and Purchases; a financial-year choice on the customer statement; Registers on Reports with
    Print (A4 landscape) and Download CSV.
  - Indexes: checked with 160,000 bills in one branch (about three years at 150 a day). A year's
    page uses `SaleInvoice(branchId, createdAt)`: 0.2 ms. A search for a number not on screen
    scans the branch's bills: about 100 ms. Good enough; a trigram index can come later if a
    business grows well past that.
  - Two clicks: type the number in Sales search (any year) and click the bill; or pick the year.
  - Tests: registers and limits in `exports.test.ts`; a two-year-old bill, credit note and
    purchase in `list-paging.test.ts`; `period.test.ts`; e2e `registers.spec.ts`.
- 2026-12-21: item 8, IFF for quarterly filers:
  - `BusinessSettings.gstFilingFrequency` (MONTHLY / QUARTERLY), migration
    `20261221190000_gst_filing_frequency`. One setting for the business, though QRMP is chosen per
    GSTIN: a business with GSTINs on different schemes isn't covered.
  - `buildIff` in `gstr1.ts`: the month's B2B and CDNR from `buildGstr1` itself, so they can't
    drift apart. Invoices are taken oldest first up to ₹50 lakh (`IFF_INVOICE_LIMIT`); the rest are
    named in a warning and stay in the quarter's GSTR-1. All CDNR notes go in.
  - `GET /gst/iff?gstin&month`, quarterly filers only, months 1 and 2 of a quarter. IFF is marked
    filed like GSTR-1 (`GstFiling.returnType = 'IFF'`, `/gst/filings` with `returnType`).
  - Quarter's GSTR-1: for each month whose IFF is marked filed, the same selection is left out of
    B2B and CDNR (`furnished`), with a warning naming the months. HSN, nil and document summaries
    still cover the whole quarter.
  - Cancelling: a quarterly filer's B2B bill of months 1–2 is blocked once that month's IFF is
    marked filed, and "not filed yet" is asked after the 13th of the next month. Other bills wait
    for the quarter's GSTR-1 (the 13th after the quarter). Monthly filers are unchanged (the 11th).
    The cancel dialog names the return and its due date.
  - Web: Settings → "GSTR-1 filing"; the GST screen offers IFF for quarterly filers and starts
    on the quarter.
  - Not yet checked: the IFF JSON upload on the portal (the "done when"). It is the GSTR-1
    layout with only `b2b` and `cdnr`, which is my reading of the offline tool's IFF import.
    That needs the same portal test as item 1, on a quarterly test registration.
  - Tests: `iff.test.ts`, IFF and quarter cases in `gstr1-builder.test.ts`, due dates in
    `cancellation.test.ts`, e2e `iff.spec.ts`.
- 2026-12-22: item 9, activity history:
  - `GET /audit` takes `from`/`to` (business time zone) and pages by `before` + `beforeId`.
    Entries made at the same moment no longer skip a page boundary.
  - Activity screen: "When" defaults to the last 90 days (today and the 89 before). It also offers
    the last six financial years, custom dates, and all dates. The screen says what it shows and
    that nothing is deleted.
  - Nothing deletes or edits `AuditEvent` (checked: no delete or update in the API). Only deleting
    a whole business removes its log.
  - Tests: a 91-day-old entry is left out of the default range, found by its day and still stored
    (`audit.test.ts`); `lastDays` in `period.test.ts`; e2e `activity.spec.ts`.
- 2026-12-22: item 10, GSTR-9 working report (point 14):
  - `apps/api/src/gst/gstr9.ts` (`buildGstr9`), served by `GET /gst/gstr9?gstin&fy`. Built from
    `buildGstr1` for the year and for each month, and the GSTR-3B ITC query, so the figures match
    the monthly returns.
  - Table 4: 4A B2C (B2C small net of its credit notes, as GSTR-1 reports it, plus B2C large),
    4B B2B, 4I credit notes (CDNR and CDNUR), 4N net. Table 5: nil, exempt and non-GST, and
    turnover (5N). Table 6B: ITC on eligible purchases. 7H: reversed on goods sent back. Table 9:
    tax payable only. Table 17: outward HSN, B2B and B2C merged. Table 18: purchases by the
    item's current HSN (purchase lines keep no HSN of their own). Then month by month.
  - Warnings: optional up to ₹2 crore turnover (all GSTINs); the year isn't over yet; purchased
    items without HSN. GSTR-1 errors for the year carry over.
  - Not covered: tax paid, late fee or interest (Tables 9 and 14 paid columns); amendments made
    on the portal; Table 8 (GSTR-2B against books). The screen says so.
  - Web: GST screen → "GSTR-9 (annual, working report)", financial year, CSV (all tables in one
    file) and Print.
  - Tests: `gstr9.test.ts` (a backdated FY 2025-26 with B2C, B2B, exempt sales, credit notes,
    a purchase and a return), e2e `gstr9.spec.ts`.
- 2026-12-22: item 10, Offline Tool CSVs (point 15):
  - `apps/api/src/gst/gstr1-offline.ts` (`gstr1OfflineCsvs`) turns the GSTR-1 JSON into one CSV
    per section with the Offline Tool template's headings: b2b, b2cl, b2cs, cdnr, cdnur, exemp,
    hsn(b2b), hsn(b2c), docs. Only sections with rows are written. Built from the JSON, so the
    two can't disagree.
  - Formats: dates dd-Mmm-yyyy; place of supply "29-Karnataka" with the tool's spellings
    ("Jammu & Kashmir", "Lakshdweep", "Andaman & Nicobar Islands"); units "NOS-NUMBERS"; one row
    per rate; invoice type "Regular B2B"; HSN "Total Value" is taxable value plus tax.
  - `GET /gst/gstr1-offline.zip?gstin&from&to` (admins): the CSVs and a READ-ME with row counts
    and the same checks. Web: "Offline Tool CSVs (zip)" beside the JSON button, disabled while
    there are errors, as the JSON is.
  - Not verified: import into the current Offline Tool version. Headings, state and UQC names
    change between versions; test one month before relying on it. Receiver Name is left blank
    (optional in the tool).
  - Tests: `gstr1-builder.test.ts` (every section), `gstr1.test.ts` (the zip), e2e
    `gstr1-offline.spec.ts`.
